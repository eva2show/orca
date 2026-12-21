import { AcpStructuredOptions } from '../../src/main/acp/options/acp-structured-options'
import { ANTIGRAVITY_ACP_DIALECT } from '../../src/main/acp/acp-dialects/antigravity-dialect'
import { discardAntigravityListingSession } from '../../src/main/antigravity/antigravity-listing-session'
import { setAppEnvironment } from '../../src/shared/app-lifecycle/app-environment'
import { createNodeServiceEnvironment } from '../../src/main/backend/node-service-environment'
import { isAbsolute, join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createAcpAgentConnection } from '../../src/main/acp/process/acp-agent-connection'
import { ORCA_ACP_CLIENT_INFO } from '../../src/main/acp/launch/acp-client-info'
import {
  standaloneAccount,
  standaloneCommand,
  standaloneHome,
  standaloneEnv,
  scrubStandalone
} from '../../src/main/antigravity/standalone-acp'
import { readAntigravitySignInLine } from '../../src/main/antigravity/standalone-sign-in-url'

async function main() {
  const [mode, state] = process.argv.slice(2)
  if (!standaloneCommand) {
    throw new Error('Set ORCA_ANTIGRAVITY_ACP_SERVER to an absolute server path.')
  }
  const login = mode === 'login'
  const smoke = mode === 'smoke'
  const checkLink = mode === 'probe-login'
  if (
    login || smoke
      ? !state || !isAbsolute(state) || (login && !process.stdout.isTTY)
      : !checkLink && mode !== 'probe'
  ) {
    throw new Error(
      'Use probe, probe-login, smoke or login <absolute Orca profile directory> in a local terminal.'
    )
  }
  const cwd = await mkdtemp(join(tmpdir(), 'orca-acp-'))
  try {
    setAppEnvironment(
      createNodeServiceEnvironment({
        getPath: () => cwd,
        getAppPath: () => join(import.meta.dirname, '../..'),
        isPackaged: () => false,
        getVersion: () => '1'
      }).environment
    )
    const env = { ...standaloneEnv, GEMINI_HOME: standaloneHome(login || smoke ? state : cwd).path }
    const envToDelete = scrubStandalone({}, process.env).filter((key) => !(key in env))
    await standaloneAccount.prepare(env)
    let receivedLink = false
    let sessionId: string | undefined
    const connection = createAcpAgentConnection(
      { command: standaloneCommand, args: [], cwd, env, envToDelete },
      {
        clientInfo: ORCA_ACP_CLIENT_INFO,
        peer: { requestTimeoutMs: login ? 300000 : 60000 },
        signIn: {
          read: readAntigravitySignInLine,
          link: (url: string) => {
            if (receivedLink) {
              return
            }
            receivedLink = true
            if (login) {
              console.log(`请在本机打开以下 Google 授权链接，请勿转发。\n${url}`)
            } else {
              void connection.close()
            }
          }
        }
      }
    )
    const timeout = setTimeout(() => connection.close(), login ? 300000 : 60000)
    try {
      const response = await connection.initialize()
      if (
        response.agentInfo?.name !== 'antigravity-acp' ||
        !response.authMethods?.some((m) => m.id === 'oauth-personal')
      ) {
        throw new Error('Incompatible ACP server')
      }
      console.log(
        'ACP',
        response.protocolVersion,
        response.agentInfo.version,
        response.authMethods.map((m) => m.id)
      )
      if (checkLink) {
        await connection.authenticate('oauth-personal').catch((error) => {
          if (!receivedLink) {
            throw error
          }
        })
        if (!receivedLink) {
          throw new Error('Missing link')
        }
        console.log('Validated Google login URL and loopback callback.')
      }
      if (login || smoke) {
        const session = await connection.start({
          cwd,
          mcpServers: [],
          authMethodId: 'oauth-personal',
          authenticateBeforeSession: true
        })
        sessionId = session.sessionId
        const options = new AcpStructuredOptions(ANTIGRAVITY_ACP_DIALECT)
        options.adoptSession(session.response, 'new')
        const models = options.read().models.filter((m) => /gemini/i.test(m.id))
        if (!models.length) {
          throw new Error('No Gemini models')
        }
        console.log('已成功创建会话，Gemini 模型数量', models.length)
        if (smoke) {
          const model = options.read().current.model
          if (!model || !models.some((m) => m.id === model)) {
            throw new Error('Default model is not Gemini')
          }
          console.log('Gemini', model)
          let reply = ''
          connection.subscribe((event) => {
            if (event.kind === 'known') {
              const update = event.notification.update
              if (
                update.sessionUpdate === 'agent_message_chunk' &&
                update.content.type === 'text'
              ) {
                reply += update.content.text
              }
            }
          })
          const response = await connection.prompt([
            { type: 'text', text: 'Reply with exactly ORCA_OK and nothing else. Do not use tools.' }
          ])
          if (response.stopReason !== 'end_turn' || reply.trim() !== 'ORCA_OK') {
            throw new Error('Unexpected response')
          }
          console.log('Gemini reply verified: ORCA_OK')
        }
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'No Gemini models') {
        throw new Error('已建立会话，但没有列出 Gemini 模型。')
      }
      throw new Error(
        error instanceof Error &&
          /not eligible|not currently available in your location/i.test(error.message)
          ? 'Google declined account eligibility.'
          : 'ACP initialization or authentication failed.'
      )
    } finally {
      clearTimeout(timeout)
      if ((await connection.close()) && sessionId) {
        await discardAntigravityListingSession({
          sessionId,
          cwd,
          accountHomePath: env.GEMINI_HOME
        })
      }
    }
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}
main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
