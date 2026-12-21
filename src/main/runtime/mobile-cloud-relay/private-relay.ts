import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readNodeFileSyncWithinLimit } from '../../../shared/file-content/node-bounded-file-reader'
import { isCanonicalHttpsOrigin } from './director/relay-origin-validation'
import type { RelayAuthContext } from './authentication/relay-auth-identity'

export type PrivateRelay = {
  desktopPairing: boolean
  relayDirectorUrl: string
  relayTokenEndpoint: string
  readContext: () => Promise<RelayAuthContext | null>
}

function readConfig(path: string): Record<string, unknown> {
  try {
    const raw = readNodeFileSyncWithinLimit(path, 8192, { regularFileOnly: true })
    const value: unknown = JSON.parse(raw.buffer.toString('utf8'))
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>
    }
  } catch {
    // Never surface parser excerpts from the node credential file.
  }
  throw new Error('private_relay_config_unreadable')
}

export function loadPrivateRelay(userDataPath: string, home = homedir()): PrivateRelay | null {
  const file = join(userDataPath, 'private-relay.json')
  if (!existsSync(file)) {
    return null
  }
  const { hub, director, nodeId, desktopPairing } = readConfig(file)
  if (
    typeof hub !== 'string' ||
    !isCanonicalHttpsOrigin(hub) ||
    typeof director !== 'string' ||
    !isCanonicalHttpsOrigin(director) ||
    typeof nodeId !== 'string' ||
    !/^[nw]_[a-f0-9]{16}$/.test(nodeId)
  ) {
    throw new Error('private_relay_invalid_config')
  }
  return {
    desktopPairing: desktopPairing === true,
    relayDirectorUrl: director,
    relayTokenEndpoint: `${hub}/api/node/relay-token`,
    readContext: async () => {
      const fileName = nodeId.startsWith('w_') ? 'work-node.json' : 'node.json'
      const node = readConfig(join(home, '.aihub', fileName))
      if (
        node.hub !== hub ||
        node.nodeId !== nodeId ||
        typeof node.nodeToken !== 'string' ||
        !node.nodeToken
      ) {
        return null
      }
      return {
        identity: { userId: nodeId, profileId: nodeId, organizationId: '' },
        accessToken: node.nodeToken,
        relayEntitled: true
      }
    }
  }
}
