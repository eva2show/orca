import { basename, isAbsolute, join } from 'node:path'
import {
  isLegacyAgentSessionAccountHome,
  type AgentSessionAccountHome
} from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { ANTIGRAVITY_ACP_HOME } from '../../shared/agent-session/lifecycle/provider-handles/antigravity-session-origin'
import { hostFolderAccountBinding } from '../acp/launch/acp-account-binding'
import {
  ANTIGRAVITY_BROWSER_COMMAND,
  antigravityBrowserHelperWorks
} from './antigravity-browser-helper'
import { scrubAgyOrcaHomeEnvironment } from './antigravity-agy-orca-home-environment'

const folder = 'antigravity-standalone-acp'
const binding = hostFolderAccountBinding('GEMINI_HOME', folder, [ANTIGRAVITY_ACP_HOME])
const executable = process.platform === 'win32' ? 'agy_acp_server.exe' : 'agy_acp_server.par'
const configured = process.env.ORCA_ANTIGRAVITY_ACP_SERVER
export const standaloneEnabled = Boolean(configured)
export const standaloneCommand =
  configured && isAbsolute(configured) && basename(configured) === executable
    ? configured
    : undefined

export function standaloneHome(stateDirectory: string) {
  return { variable: 'GEMINI_HOME', path: join(stateDirectory, folder) }
}

export function isStandaloneHome(home: AgentSessionAccountHome): boolean {
  return (
    isLegacyAgentSessionAccountHome(home) &&
    home.variable === 'GEMINI_HOME' &&
    basename(home.path) === folder
  )
}

export const standaloneEnv = {
  AGY_ACP_FORCE_FILE_STORAGE: '1',
  BROWSER: ANTIGRAVITY_BROWSER_COMMAND,
  PYTHONUNBUFFERED: '1',
  ...(process.platform === 'win32' ? { ELECTRON_RUN_AS_NODE: '1' } : {})
}

export function scrubStandalone(env: Record<string, string>, inherited: NodeJS.ProcessEnv) {
  const removed = scrubAgyOrcaHomeEnvironment(env, inherited)
  for (const key of new Set([...Object.keys(inherited), ...Object.keys(env)])) {
    if (/^(ANTIGRAVITY_|GEMINI_(?!HOME$)|ORCA_ANTIGRAVITY_ACP_SERVER$)/i.test(key)) {
      delete env[key]
      removed.push(key)
    }
  }
  return removed
}

export const standaloneAccount = {
  ...binding,
  prepare: async (env: Readonly<Record<string, string>>) => {
    if (!standaloneCommand) {
      throw new Error(
        `Set ORCA_ANTIGRAVITY_ACP_SERVER to the absolute path of ${executable} on this host.`
      )
    }
    if (!(await antigravityBrowserHelperWorks())) {
      throw new Error('Cannot safely capture Antigravity sign-in links.')
    }
    await binding.prepare?.(env)
  }
}
