import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { GeminiAcpQuota, GeminiAcpWindow } from '../../shared/agent-usage/gemini-acp-quota'

type Bucket = {
  bucketId?: string
  displayName?: string
  window?: string
  disabled?: boolean
  remainingFraction?: number
  resetTime?: string
}
type Reply = {
  groups?: { displayName?: string; buckets?: Bucket[] }[]
  buckets?: Bucket[]
  models?: Record<string, { quotaInfo?: Bucket; weeklyQuotaInfo?: Bucket }>
}
const origins = ['https://daily-cloudcode-pa.googleapis.com', 'https://cloudcode-pa.googleapis.com']

export function readWindows(reply: Reply, now: number) {
  const rows = new Map<string, GeminiAcpWindow>()
  function add(id: string, label: string, period: string, bucket?: Bucket) {
    const remaining = bucket?.remainingFraction
    if (
      !bucket ||
      bucket.disabled ||
      typeof remaining !== 'number' ||
      !Number.isFinite(remaining) ||
      remaining < 0 ||
      remaining > 1 ||
      !id
    ) {
      return
    }
    const at = Date.parse(bucket.resetTime ?? '')
    const duration = period === '5h' ? 18000000 : period === 'weekly' ? 604800000 : 0
    const synthetic = remaining === 1 && duration && Math.abs(at - now - duration) < 60000
    rows.set(id, {
      label,
      period,
      remaining,
      resetAt: !synthetic && Number.isFinite(at) && at > now ? at : null
    })
  }
  for (const group of [...(reply.groups ?? []), { displayName: '', buckets: reply.buckets }]) {
    for (const b of group.buckets ?? []) {
      if (!b.bucketId) {
        continue
      }
      add(b.bucketId, group.displayName || b.displayName || b.bucketId, b.window ?? '', b)
    }
  }
  for (const [name, m] of Object.entries(reply.models ?? {})) {
    if (!/^gemini-/i.test(name)) {
      continue
    }
    add(name, name, '', m.quotaInfo)
    add(`${name}-weekly`, name, 'weekly', m.weeklyQuotaInfo)
  }
  return [...rows.values()]
}

async function query(file: string): Promise<GeminiAcpQuota> {
  const checkedAt = Date.now()
  const empty = (status: GeminiAcpQuota['status']) => ({ checkedAt, status, windows: [] })
  const login = await readFile(file, 'utf8')
    .then((s) => JSON.parse(s))
    .catch(() => null)
  if (!login?.client_id || !login.client_secret || !login.refresh_token) {
    return empty('signin')
  }
  const version =
    process.env.ORCA_ANTIGRAVITY_ACP_SERVER?.match(
      /[\\/](\d+\.\d+\.\d+)[\\/]agy_acp_server/
    )?.[1] ?? 'unknown'
  const signal = AbortSignal.timeout(18000)
  const auth = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    redirect: 'error',
    signal,
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: login.client_id,
      client_secret: login.client_secret,
      refresh_token: login.refresh_token
    })
  })
  if (!auth.ok) {
    return empty(auth.status === 400 || auth.status === 401 ? 'signin' : 'network')
  }
  const { access_token } = (await auth.json()) as { access_token?: string }
  if (!access_token) {
    return empty('signin')
  }
  let denied = false
  let answered = false
  for (const method of ['retrieveUserQuotaSummary', 'fetchAvailableModels']) {
    for (const origin of origins) {
      try {
        const result = await fetch(`${origin}/v1internal:${method}`, {
          method: 'POST',
          redirect: 'error',
          signal,
          headers: {
            'User-Agent': `antigravity/acp/${version} (neo; os_type=${process.platform}; arch=${process.arch})`,
            Authorization: `Bearer ${access_token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ project: login.project_id || undefined })
        })
        if (!result.ok) {
          if (result.status === 403) {
            denied = true
          }
          continue
        }
        const windows = readWindows((await result.json()) as Reply, checkedAt)
        answered = true
        if (windows.some((w) => /gemini/i.test(w.label))) {
          return {
            checkedAt,
            status: 'ok',
            windows: windows.filter((w) => /gemini/i.test(w.label))
          }
        }
      } catch {
        if (signal.aborted) {
          break
        }
      }
    }
  }
  return empty(answered ? 'unavailable' : denied ? 'denied' : 'network')
}

let cached: { key: string; until: number; result: Promise<GeminiAcpQuota> } | undefined
export async function geminiAcpQuota(profile: string) {
  const file = join(profile, 'antigravity-standalone-acp', 'antigravity-acp', 'acp_token.json')
  const key =
    file +
    (await stat(file)
      .then((s) => s.mtimeMs)
      .catch(() => 0))
  if (cached?.key === key && cached.until > Date.now()) {
    return cached.result
  }
  const result = query(file).catch((): GeminiAcpQuota => ({
    status: 'network',
    checkedAt: Date.now(),
    windows: []
  }))
  cached = { key, until: Date.now() + 30000, result }
  return result
}
