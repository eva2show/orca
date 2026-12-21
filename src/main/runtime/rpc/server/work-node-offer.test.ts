import { afterEach, expect, it, vi } from 'vitest'
import { startHostOverRelay } from '../testing/relay-runtime-host.test-fixtures'
import { createOwnerPairingOffer } from './pairing/pairing-offer-requests'
import { PairingCreateOfferParamsSchema } from '../../../../shared/remote-runtime/pairing/pairing-create-offer-contract'
import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
  for (const fn of cleanup.splice(0).toReversed()) {
    await fn()
  }
})

it('limits node grants to fresh expiring offers without remote address or desktop-control overrides', async () => {
  const { server } = await startHostOverRelay(cleanup, { privateDesktop: true })
  // Only advertise a test address. The fixture listener must stay on loopback.
  const host = {
    getNetworkExposureBindHost: () => '192.0.2.1',
    getBoundWebSocketHost: () => '127.0.0.1',
    ensureNetworkExposure: async () => {},
    createPairingOffer: server.createPairingOffer.bind(server),
    withDesktopRelayInvite: server.withDesktopRelayInvite.bind(server),
    createMobilePairingOffer: server.createMobilePairingOffer.bind(server)
  }
  const params = { workNode: true, scope: 'runtime', relay: true }
  expect(
    PairingCreateOfferParamsSchema.safeParse({ ...params, grantDesktopControl: true }).success
  ).toBe(false)
  expect(
    PairingCreateOfferParamsSchema.safeParse({ ...params, address: 'other.test' }).success
  ).toBe(false)
  const result = await createOwnerPairingOffer(host, PairingCreateOfferParamsSchema.parse(params))
  if (!result.available) {
    throw new Error(result.reason)
  }
  const offer = parsePairingCode(result.pairingUrl)
  expect(offer?.desktopRelay).toBeDefined()
  expect(offer?.scope).toBe('runtime')
  const device = server.getDeviceRegistry()!.getDevice(result.deviceId)!
  expect(device.offerExpiresAt! - device.pairedAt).toBe(120000)
})
