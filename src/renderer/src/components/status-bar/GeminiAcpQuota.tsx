import {
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent
} from '@/components/ui/dropdown-menu'
import { useEffect, useState, useCallback, useRef } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { useTranslate, useIntlLocale } from '@/i18n/use-translate'
import type { GeminiAcpQuota } from '../../../../shared/agent-usage/gemini-acp-quota'

import type { ProviderRateLimits } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'

export function useGeminiAcpQuota(enabled = true) {
  const [quota, setQuota] = useState<GeminiAcpQuota | null>(null)
  const [busy, setBusy] = useState(false)
  const active = useRef(false)
  const load = useCallback(async () => {
    if (active.current) {
      return
    }
    active.current = true
    setBusy(true)
    try {
      setQuota((await window.api.app.getGeminiAcpQuota?.()) ?? null)
    } catch {
      setQuota(null)
    } finally {
      setBusy(false)
      active.current = false
    }
  }, [])
  useEffect(() => {
    if (!enabled) {
      return
    }
    void load()
    const timer = setInterval(() => {
      if (!document.hidden) {
        void load()
      }
    }, 60000)
    return () => clearInterval(timer)
  }, [enabled, load])
  return { quota, busy, load }
}

export function geminiAcpReading(quota: GeminiAcpQuota | null): ProviderRateLimits {
  const windows = quota?.windows ?? []
  const standard =
    windows.every((w) => ['5h', 'weekly'].includes(w.period)) &&
    new Set(windows.map((w) => w.period)).size === windows.length
  const buckets = windows.map((w) => ({
    name: [w.label, w.period].filter(Boolean).join(' · '),
    usedPercent: (1 - w.remaining) * 100,
    windowMinutes: w.period === 'weekly' ? 10080 : w.period === '5h' ? 300 : 0,
    resetsAt: w.resetAt,
    resetDescription: null
  }))
  return {
    provider: 'gemini',
    session: standard ? (buckets.find((w) => w.windowMinutes === 300) ?? null) : null,
    weekly: standard ? (buckets.find((w) => w.windowMinutes === 10080) ?? null) : null,
    buckets: standard ? undefined : buckets,
    updatedAt: quota?.checkedAt ?? 0,
    status: !quota ? 'fetching' : quota.status === 'ok' ? 'ok' : 'error',
    error: null
  }
}

export function GeminiAcpQuotaPanel() {
  const reading = useGeminiAcpQuota()
  return <GeminiAcpDetails {...reading} />
}

function GeminiAcpDetails({ quota, busy, load }: ReturnType<typeof useGeminiAcpQuota>) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const status = quota?.status
  const error =
    status === 'signin'
      ? t('accounts.antigravity.acpsignin', 'Sign in with Google in a Gemini ACP chat.')
      : status === 'denied'
        ? t('accounts.antigravity.acpdenied', 'Google denied access to quota information.')
        : status === 'unavailable'
          ? t('accounts.antigravity.acpunavailable', 'Google did not report Gemini quota.')
          : t('accounts.antigravity.acpnetwork', 'Check your connection and retry.')
  return (
    <section className="space-y-2 border-b px-3 py-2 text-xs" aria-label="Gemini ACP">
      <div className="flex items-center gap-2">
        <span className="font-medium">
          Gemini ACP · {t('accounts.antigravity.acpremaining', 'Remaining')}
        </span>
        <span className="ml-auto text-muted-foreground">
          {quota && status === 'ok'
            ? `${t('accounts.antigravity.acpupdated', 'Updated')} ${new Date(
                quota.checkedAt
              ).toLocaleTimeString(locale, {
                hour: '2-digit',
                minute: '2-digit'
              })}`
            : null}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          disabled={busy}
          aria-label={t('accounts.antigravity.acprefresh', 'Refresh Gemini quota')}
          onClick={() => void load()}
        >
          <RefreshCw className={busy ? 'animate-spin' : ''} />
        </Button>
      </div>
      {quota?.windows.map((w, i) => {
        const period =
          w.period === '5h'
            ? t('accounts.antigravity.acpshort', '5 hours')
            : w.period === 'weekly'
              ? t('accounts.antigravity.acpweekly', 'Weekly')
              : w.period
        const label =
          w.label === 'Gemini Models' && period
            ? period
            : [w.label, period].filter(Boolean).join(' · ')
        const value = w.remaining * 100
        const percent =
          value > 0 && value < 0.001
            ? '<0.001%'
            : value < 100 && value > 99.999
              ? '>99.999%'
              : new Intl.NumberFormat(locale, {
                  style: 'percent',
                  maximumFractionDigits: value < 1 || value > 99 ? 3 : 2
                }).format(w.remaining)
        return (
          <div key={i} className="space-y-1">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span>{label}</span>
              <span className="font-medium tabular-nums">{percent}</span>
              {w.resetAt ? (
                <span className="ml-auto text-muted-foreground">
                  {t('accounts.antigravity.acpreset', 'Resets')}{' '}
                  {new Date(w.resetAt).toLocaleString(locale, {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit'
                  })}
                </span>
              ) : null}
            </div>
            <Progress
              aria-label={label}
              aria-valuetext={percent}
              className="h-1"
              value={Math.min(100, value)}
            />
          </div>
        )
      })}
      {!busy && status !== 'ok' ? <div className="text-muted-foreground">{error}</div> : null}
    </section>
  )
}

export function GeminiAcpMenu({
  acp,
  children
}: {
  acp: ReturnType<typeof useGeminiAcpQuota>
  children: React.ReactNode
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className="w-full items-center gap-3 px-3.5 py-2.5">
        {children}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        className="w-80"
        collisionPadding={{ top: 8, bottom: 32, left: 8, right: 8 }}
        scrollable
      >
        <GeminiAcpDetails {...acp} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
