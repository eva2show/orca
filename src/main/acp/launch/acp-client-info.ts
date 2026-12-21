import type { Implementation } from '../generated/acp-protocol.generated'
import type { AcpLaunchSpec } from './acp-launch-contract'

export const ORCA_ACP_CLIENT_INFO: Implementation = { name: 'orca', version: '1' }

/** The identity initialize sends to a spec's agent. */
export function acpClientInfo(
  spec: Pick<AcpLaunchSpec, 'clientInfo'>,
  fallback: Implementation = ORCA_ACP_CLIENT_INFO
): Implementation {
  return spec.clientInfo ?? fallback
}

export function acpListingConnectionOptions(spec: Pick<AcpLaunchSpec, 'clientInfo' | 'signIn'>) {
  return { clientInfo: acpClientInfo(spec), ...(spec.signIn ? { signIn: spec.signIn } : {}) }
}
