import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { PairingOffer } from '../../../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import {
  encodePairingOffer,
  parsePairingCode
} from '../../../../shared/remote-runtime/pairing/pairing'
import { pairedRuntimeConnectionFromOffer } from '../../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { exchangeRemotePairingTicket } from '../../../../shared/remote-runtime/pairing/remote-pairing-ticket-exchange'
import { RemoteRuntimeSharedControlConnection } from '../../../../shared/remote-runtime/control/remote-runtime-shared-control-connection'
import { relayRuntimeChannelOpener } from '../../../../shared/remote-runtime/control/remote-runtime-relay-authenticated-channel'
import { NODE_RELAY_CLIENT_PLATFORM } from '../../../../shared/remote-runtime/relay/client/node/node-relay-client-platform'
import type { SharedHostLinkEntry } from '../../../../shared/remote-runtime/relay/client/shared-host-relay-link'
import { ELECTRON_REMOTE_RUNTIME_CLIENT_CAPABILITIES } from '../../../../shared/remote-runtime/protocol/electron-remote-runtime-client-capabilities'
import type { RuntimeStatus } from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { privateRuntimeSecrets, sealPrivateRoute } from '../connections/private-runtime-route'

export async function verifyDesktopRelay(
  offer: PairingOffer,
  platform = NODE_RELAY_CLIENT_PLATFORM
) {
  const relay = offer.desktopRelay
  const hostId = createHash('sha256')
    .update(Buffer.from(offer.publicKeyB64, 'base64'))
    .digest('base64url')
    .slice(0, 16)
  if (
    !relay ||
    relay.relayHostId !== hostId ||
    !offer.pairedDeviceId ||
    relay.cellUrl !== relay.directorUrl
  ) {
    throw new Error('Invalid private desktop relay offer.')
  }
  privateRuntimeSecrets()
  let entry: SharedHostLinkEntry = {
    offer: { hostPublicKeyB64: offer.publicKeyB64, deviceId: offer.pairedDeviceId, relay }
  }
  const initial = pairedRuntimeConnectionFromOffer(offer)
  const connect = (connection: typeof initial) =>
    new RemoteRuntimeSharedControlConnection(connection, {
      clientCapabilities: ELECTRON_REMOTE_RUNTIME_CLIENT_CAPABILITIES,
      binaryChannels: true,
      openChannel: (clientCapabilities) =>
        relayRuntimeChannelOpener(connection, {
          platform,
          clientCapabilities,
          store: {
            entry: () => entry,
            save: (next) => {
              entry = next
            }
          },
          randomBytes,
          newId: randomUUID
        })
    })
  const control = connect(initial)
  try {
    const response = await control.request<RuntimeStatus>('status.get', undefined, 15000)
    return {
      response,
      finish: async (hostCapabilities: readonly string[] | undefined) => {
        const exchanged = await exchangeRemotePairingTicket({
          pairingCode: encodePairingOffer(offer),
          offer,
          hostCapabilities,
          send: async <T>(
            connection: typeof initial,
            method: string,
            params: unknown,
            timeout: number
          ) => {
            const link = connect(connection)
            try {
              return await link.request<T>(method, params, timeout)
            } finally {
              link.close()
            }
          }
        })
        const paired = parsePairingCode(exchanged)
        if (!paired) {
          throw new Error('Invalid desktop pairing response.')
        }
        const { desktopRelay: _relay, ...direct } = paired
        return encodePairingOffer({
          ...direct,
          endpoint: sealPrivateRoute(pairedRuntimeConnectionFromOffer(direct), entry)
        })
      }
    }
  } finally {
    control.close()
  }
}
