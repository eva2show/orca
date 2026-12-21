import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { ANTIGRAVITY_ACP_DIALECT } from '../acp/acp-dialects/antigravity-dialect'
import { deliverAntigravityInstructions } from '../acp/launch/acp-instructions'
import { ANTIGRAVITY_LAUNCH_GATE } from './antigravity-chat-account'
import {
  standaloneCommand,
  standaloneAccount,
  standaloneEnv,
  scrubStandalone
} from './standalone-acp'
import { discardAntigravityListingSession } from './antigravity-listing-session'
import { readAntigravitySignInLine } from './standalone-sign-in-url'

// The standalone server owns its login and transcript layout. Never apply agy session hooks.
export function standaloneLaunch(sessionHistory: AcpLaunchSpec['sessionHistory']): AcpLaunchSpec {
  return {
    agent: 'antigravity',
    command: standaloneCommand ?? 'orca-antigravity-standalone-disabled',
    ignoreAgentCommandSetting: true,
    args: () => [],
    env: standaloneEnv,
    scrubEnvironment: scrubStandalone,
    // Standalone releases do not track agy CLI versions or its background command behavior.
    dialect: {
      ...ANTIGRAVITY_ACP_DIALECT,
      outdatedBelow: undefined,
      inTurnBackgroundExecute: undefined
    },
    loginCommand: [],
    authMethod: () => 'oauth-personal',
    authMethodBeforeSession: true,
    signIn: { read: readAntigravitySignInLine },
    account: standaloneAccount,
    installDirectories: () => [],
    permissionModeConfig: {
      values: { ask: 'default', 'accept-edits': 'auto_edit', 'full-access': 'yolo' }
    },
    modelDiscovery: {
      kind: 'session',
      listingNamesConfiguredModel: false,
      inPrivateFolder: true,
      listsOnDemand: true,
      discardSession: discardAntigravityListingSession
    },
    instructions: deliverAntigravityInstructions,
    transcriptImport: null,
    sessionHistory,
    privateTempDirectory: true,
    sessionMeta: { antigravity: { disabledTools: ['run_workflow'] } },
    resumePreference: 'resume',
    launchGate: ANTIGRAVITY_LAUNCH_GATE
  }
}
