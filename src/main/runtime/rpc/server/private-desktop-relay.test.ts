import { createServer, connect, type Socket } from 'node:net'
import { randomBytes } from 'node:crypto'
import { afterEach, it, expect, vi } from 'vitest'
import { startHostOverRelay } from '../testing/relay-runtime-host.test-fixtures'
import { verifyDesktopRelay } from '../../../ipc/runtime-environments/pairing/private-desktop-pairing'
import { controlLinkOptions } from '../../../ipc/runtime-environments/connections/runtime-environment-relay-link'
import { readPrivateRoute } from '../../../ipc/runtime-environments/connections/private-runtime-route'
import {
  _resetPrivateRuntimeDirectsForTests,
  followPrivateRuntimeAddresses
} from '../../../ipc/runtime-environments/connections/private-runtime-directs'
import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import { pairedRuntimeConnectionFromOffer } from '../../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { RemoteRuntimeSharedControlConnection } from '../../../../shared/remote-runtime/control/remote-runtime-shared-control-connection'
import {
  _resetSecretStoreForTests,
  setSecretStore
} from '../../../../shared/secure-storage/secret-store'
import { sealOrcadSecret, openOrcadSecret } from '../../../orcad/credentials/orcad-secret-sealing'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
  _resetSecretStoreForTests()
  _resetPrivateRuntimeDirectsForTests()
  for (const fn of cleanup.splice(0).toReversed()) {
    await fn()
  }
})
async function lanSwitch(endpoint: string) {
  const target = new URL(endpoint)
  const sockets = new Set<Socket>()
  let online = true
  const targetPort = Number(target.port)
  const proxy = createServer((client) => {
    if (!online) {
      client.destroy()
      return
    }
    const backend = connect(targetPort, '127.0.0.1')
    sockets.add(client)
    for (const socket of [client, backend]) {
      socket.on('error', () => socket.destroy())
      socket.on('close', () => {
        client.destroy()
        backend.destroy()
        sockets.delete(client)
      })
    }
    client.pipe(backend).pipe(client)
  })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  const address = proxy.address()
  if (!address || typeof address === 'string') {
    throw new Error('No LAN port')
  }
  target.port = String(address.port)
  const setOnline = (value: boolean) => {
    online = value
    if (!online) {
      for (const socket of sockets) {
        socket.destroy()
      }
    }
  }
  cleanup.push(() => {
    setOnline(false)
    proxy.close()
  })
  return { endpoint: target.href, setOnline }
}

// Several real encrypted links open and close in turn.
it('keeps a private desktop resume bound to the paired credential across new links and revocation', async () => {
  const key = randomBytes(32)
  setSecretStore({
    isEncryptionAvailable: () => true,
    describeProtectionGap: () => null,
    encryptString: (text) => sealOrcadSecret(key, text),
    decryptString: (bytes) => openOrcadSecret(key, bytes)
  })
  const host = await startHostOverRelay(cleanup, { privateDesktop: true })
  const minted = await host.server.withDesktopRelayInvite(host.offer, true)
  if (!minted.available) {
    throw new Error(minted.reason)
  }
  const offer = parsePairingCode(minted.pairingUrl)!
  expect(offer.scope).toBe('runtime')
  const lan = await lanSwitch(offer.endpoint)
  const verified = await verifyDesktopRelay({ ...offer, endpoint: lan.endpoint }, host.platform)
  expect(verified.response.ok).toBe(true)
  const saved = await verified.finish(
    verified.response.ok ? verified.response.result.capabilities : undefined
  )
  const connection = pairedRuntimeConnectionFromOffer(parsePairingCode(saved)!)
  expect(() => readPrivateRoute({ ...connection, pairedDeviceId: 'different' })).toThrow()
  const open = () => {
    const link = new RemoteRuntimeSharedControlConnection(
      connection,
      controlLinkOptions('desk', connection, host.platform)
    )
    cleanup.push(() => link.close())
    return link
  }
  const before = host.cell.credentials.length
  const local = open()
  expect((await local.request('status.get', undefined, 5000)).ok).toBe(true)
  expect(host.cell.credentials.length).toBe(before)
  expect(readPrivateRoute(connection).entry.resume?.version).toBe(1)
  lan.setOnline(false)
  await vi.waitFor(() => expect(local.isReady()).toBe(false))
  local.close()
  const remote = open()
  const status = async () =>
    expect((await remote.request('status.get', undefined, 5000)).ok).toBe(true)
  await status()
  expect(host.cell.credentials.length).toBe(before + 1)
  lan.setOnline(true)
  await vi.waitFor(() => expect(remote.isReady()).toBe(false), { timeout: 10000 })
  await status()
  expect(host.cell.credentials.length).toBe(before + 1)
  lan.setOnline(false)
  await vi.waitFor(() => expect(remote.isReady()).toBe(false))
  await status()
  expect(host.cell.credentials.length).toBe(before + 2)
  expect(host.server.revokeRuntimeAccess(host.deviceId)).toBe(true)
  await vi.waitFor(() => expect(remote.isReady()).toBe(false))
  expect(host.revokesQueued).toHaveLength(1)
}, 30000)

// Leaving Relay takes a full multi-second LAN probe cycle.
it("returns to a direct link at the host's new address after its paired address is gone", async () => {
  const key = randomBytes(32)
  setSecretStore({
    isEncryptionAvailable: () => true,
    describeProtectionGap: () => null,
    encryptString: (text) => sealOrcadSecret(key, text),
    decryptString: (bytes) => openOrcadSecret(key, bytes)
  })
  const host = await startHostOverRelay(cleanup, { privateDesktop: true })
  const minted = await host.server.withDesktopRelayInvite(host.offer, true)
  if (!minted.available) {
    throw new Error(minted.reason)
  }
  const offer = parsePairingCode(minted.pairingUrl)!
  const old = await lanSwitch(offer.endpoint)
  const verified = await verifyDesktopRelay({ ...offer, endpoint: old.endpoint }, host.platform)
  const saved = await verified.finish(
    verified.response.ok ? verified.response.result.capabilities : undefined
  )
  const connection = pairedRuntimeConnectionFromOffer(parsePairingCode(saved)!)
  old.setOnline(false)
  const before = host.cell.credentials.length
  const link: RemoteRuntimeSharedControlConnection = new RemoteRuntimeSharedControlConnection(
    connection,
    {
      ...controlLinkOptions('desk', connection, host.platform),
      onReady: () =>
        followPrivateRuntimeAddresses(connection, async (method, params, timeoutMs) => {
          const reply = await link.request(method, params, timeoutMs)
          // This host listens on loopback, which it never lists; name its live address instead.
          return reply.ok ? { ...reply, result: { v: 1, endpoints: [offer.endpoint] } } : reply
        })
    }
  )
  cleanup.push(() => link.close())
  expect((await link.request('status.get', undefined, 5000)).ok).toBe(true)
  expect(host.cell.credentials.length).toBe(before + 1)
  // The link probes the LAN on its own multi-second schedule before it leaves Relay.
  await vi.waitFor(() => expect(link.isReady()).toBe(false), { timeout: 40000, interval: 20 })
  expect((await link.request('status.get', undefined, 5000)).ok).toBe(true)
  // No second Relay dial: the link reopened directly, while the paired address stayed dead.
  expect(host.cell.credentials.length).toBe(before + 1)
}, 60000)
