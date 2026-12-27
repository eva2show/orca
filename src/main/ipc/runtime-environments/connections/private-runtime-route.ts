import { createHash } from 'node:crypto'
import { getSecretStore } from '../../../../shared/secure-storage/secret-store'
import type { PairedRuntimeConnection } from '../../../../shared/remote-runtime/pairing/paired-runtime-connection'
import type { SharedHostLinkEntry } from '../../../../shared/remote-runtime/relay/client/shared-host-relay-link'
import { remoteRuntimeOneLinkLocallyDisabled } from '../../../../shared/remote-runtime/control/remote-runtime-one-link'
import { isTeamFeatureBlocked } from '../../../orca-profiles/cloud-auth/active-team-capabilities'
import { isDeviceManaged } from '../../../orca-profiles/managed-policy/managed-policy-state'
import { ORCA_CLOUD_TEAM_POLICY_FLAGS } from '../../../../shared/orca-profiles/orca-cloud-team-policy'

import { PRIVATE_RELAY_PREFIX as prefix } from '../../../../shared/remote-runtime/pairing/runtime-relay-endpoint'

export function isPrivateRuntimeRoute(endpoint: string): boolean {
  return endpoint.startsWith(prefix)
}

export function privateRuntimeAllowed(): boolean {
  return (
    !remoteRuntimeOneLinkLocallyDisabled() &&
    !isDeviceManaged() &&
    !isTeamFeatureBlocked(ORCA_CLOUD_TEAM_POLICY_FLAGS.mobileRelay)
  )
}

export function privateRuntimeSecrets() {
  const secrets = getSecretStore()
  if (
    !privateRuntimeAllowed() ||
    !secrets.isEncryptionAvailable() ||
    secrets.describeProtectionGap()
  ) {
    throw new Error('Private relay requires a permitted host and protected credential storage.')
  }
  return secrets
}

export function privateRouteIdentity(connection: PairedRuntimeConnection): string {
  if (!connection.pairedDeviceId || connection.credential.kind !== 'token') {
    throw new Error('Missing desktop pairing identity.')
  }
  return createHash('sha256')
    .update(
      JSON.stringify([
        connection.hostPublicKeyB64,
        connection.pairedDeviceId,
        connection.credential.deviceToken
      ])
    )
    .digest('hex')
}

export function sealPrivateRoute(
  connection: PairedRuntimeConnection,
  entry: SharedHostLinkEntry
): string {
  if (!entry.resume) {
    throw new Error('Relay did not install a resume credential.')
  }
  const record = {
    kind: 'private-runtime-v1',
    identity: privateRouteIdentity(connection),
    direct: connection.endpoint,
    resume: entry.resume
  }
  return (
    prefix + privateRuntimeSecrets().encryptString(JSON.stringify(record)).toString('base64url')
  )
}

export function readPrivateRoute(connection: PairedRuntimeConnection): {
  direct: string
  entry: SharedHostLinkEntry
} {
  const cipher = Buffer.from(connection.endpoint.slice(prefix.length), 'base64url')
  const record = JSON.parse(privateRuntimeSecrets().decryptString(cipher))
  if (
    record.kind !== 'private-runtime-v1' ||
    record.identity !== privateRouteIdentity(connection) ||
    !record.resume ||
    !/^wss?:\/\//.test(record.direct)
  ) {
    throw new Error('Private route does not match this device.')
  }
  return { direct: record.direct, entry: { resume: record.resume } }
}
