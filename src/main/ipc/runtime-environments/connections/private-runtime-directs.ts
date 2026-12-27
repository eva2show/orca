import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { getAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import type { AuthenticatedRuntimeChannelOpener } from '../../../../shared/remote-runtime/control/remote-runtime-authenticated-channel'
import type { PairedRuntimeConnection } from '../../../../shared/remote-runtime/pairing/paired-runtime-connection'
import {
  PAIRING_GET_DIRECT_ENDPOINTS_METHOD,
  PairingGetDirectEndpointsResultSchema
} from '../../../../shared/remote-runtime/pairing/pairing-direct-endpoints-contract'
import type { RuntimeRpcResponse } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { writeSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import {
  isPrivateRuntimeRoute,
  privateRouteIdentity,
  privateRuntimeSecrets
} from './private-runtime-route'

const FILE = 'private-runtime-directs.json'
const MAX_ADDRESSES = 8
const MAX_HOSTS = 64
const REQUEST_TIMEOUT_MS = 10_000

const SavedSchema = lazyZodSchema(() =>
  z.record(z.string(), z.array(z.string().regex(/^wss?:\/\//)).max(MAX_ADDRESSES))
)

/** The addresses a privately paired host said are its own; the next dial goes to the first. */
const known = new Map<string, string[]>()
let loaded = false

function savedPath(): string {
  return join(getAppEnvironment().getPath('userData'), FILE)
}

function load(): void {
  if (loaded) {
    return
  }
  loaded = true
  try {
    const path = savedPath()
    if (!existsSync(path)) {
      return
    }
    const { sealed } = JSON.parse(readFileSync(path, 'utf8')) as { sealed: string }
    const text = privateRuntimeSecrets().decryptString(Buffer.from(sealed, 'base64'))
    for (const [id, addresses] of Object.entries(SavedSchema.parse(JSON.parse(text)))) {
      known.set(id, addresses)
    }
  } catch {
    // Unreadable addresses only cost speed: the paired address and Relay still work.
  }
}

function save(): void {
  try {
    const text = JSON.stringify(Object.fromEntries([...known].slice(-MAX_HOSTS)))
    const sealed = privateRuntimeSecrets().encryptString(text).toString('base64')
    writeSecureJsonFile(savedPath(), { sealed })
  } catch {
    // Kept for this run; the next connection learns them again.
  }
}

function learn(id: string, listed: readonly string[]): void {
  const previous = known.get(id) ?? []
  const own = [...new Set(listed)].filter((address) => /^wss?:\/\//.test(address))
  if (own.length === 0) {
    return
  }
  // An address that answered from here stays first while the host still lists it.
  const kept = previous[0] !== undefined && own.includes(previous[0]) ? [previous[0]] : []
  const next = [...new Set([...kept, ...own])].slice(0, MAX_ADDRESSES)
  if (next.join() !== previous.join()) {
    known.delete(id)
    known.set(id, next)
    save()
  }
}

/** Asks a privately paired host for its current addresses; an older host refuses and changes nothing. */
export function followPrivateRuntimeAddresses(
  connection: PairedRuntimeConnection,
  request: (
    method: string,
    params: unknown,
    timeoutMs: number
  ) => Promise<RuntimeRpcResponse<unknown>>
): void {
  if (!isPrivateRuntimeRoute(connection.endpoint)) {
    return
  }
  load()
  void request(PAIRING_GET_DIRECT_ENDPOINTS_METHOD, {}, REQUEST_TIMEOUT_MS)
    .then((reply) => {
      const listed = reply.ok
        ? PairingGetDirectEndpointsResultSchema.safeParse(reply.result).data
        : undefined
      if (listed) {
        learn(privateRouteIdentity(connection), listed.endpoints)
      }
    })
    .catch(() => {
      // A socket that dropped before the answer asks again on its next ready.
    })
}

/**
 * Dials one address per attempt and moves on after a miss, so reconnects and LAN probes walk every
 * address. The host key authenticates each one; an address now held by another machine only misses.
 */
export function rotatingPrivateDirect(
  connection: PairedRuntimeConnection,
  paired: string,
  dial: (endpoint: string) => AuthenticatedRuntimeChannelOpener,
  cursor: { misses: number }
): AuthenticatedRuntimeChannelOpener {
  const id = privateRouteIdentity(connection)
  return (events) => {
    load()
    const addresses = [...new Set([...(known.get(id) ?? []), paired])]
    const endpoint = addresses[cursor.misses % addresses.length] ?? paired
    let settled = false
    const miss = (): void => {
      if (!settled) {
        settled = true
        cursor.misses += 1
      }
    }
    const opened = dial(endpoint)({
      ...events,
      onAuthenticated: () => {
        if (!settled) {
          settled = true
          cursor.misses = 0
          if (addresses[0] !== endpoint) {
            promote(id, addresses, endpoint)
          }
        }
        events.onAuthenticated()
      },
      onClosed: (...closed) => {
        miss()
        events.onClosed(...closed)
      }
    })
    if (!opened.ok) {
      miss()
      return opened
    }
    const { channel } = opened
    return {
      ok: true,
      channel: {
        ...channel,
        close: () => {
          miss()
          channel.close()
        }
      }
    }
  }
}

function promote(id: string, addresses: readonly string[], endpoint: string): void {
  known.set(id, [...new Set([endpoint, ...addresses])].slice(0, MAX_ADDRESSES))
  save()
}

export function _resetPrivateRuntimeDirectsForTests(): void {
  known.clear()
  loaded = false
}
