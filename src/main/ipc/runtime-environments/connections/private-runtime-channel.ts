import type {
  AuthenticatedRuntimeChannel,
  AuthenticatedRuntimeChannelOpener
} from '../../../../shared/remote-runtime/control/remote-runtime-authenticated-channel'
import { RemoteRuntimeClientError } from '../../../../shared/remote-runtime/remote-runtime-client-error'

// Only switch before dispatch. An established connection returns through the normal reconnect
// path so subscription recovery and uncertain writes keep the same semantics as a socket loss.
export function preferPrivateDirect(
  direct: AuthenticatedRuntimeChannelOpener,
  relay: AuthenticatedRuntimeChannelOpener
): AuthenticatedRuntimeChannelOpener {
  return (events) => {
    let active: AuthenticatedRuntimeChannel | undefined
    let probe: AuthenticatedRuntimeChannel | undefined
    let deadline: ReturnType<typeof setTimeout> | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let closed = false
    let ready = false
    let usingRelay = false
    const stopProbe = () => {
      clearTimeout(deadline)
      clearTimeout(retry)
      probe?.close()
      probe = undefined
    }
    const close = () => {
      if (closed) {
        return
      }
      closed = true
      stopProbe()
      active?.close()
    }
    let confirmed = false
    const schedule = () => {
      if (!closed) {
        retry = setTimeout(checkLan, confirmed ? 1500 : 4000)
        retry.unref()
      }
    }
    function checkLan() {
      if (closed) {
        return
      }
      let settled = false
      const failed = () => {
        if (settled || closed) {
          return
        }
        settled = true
        confirmed = false
        stopProbe()
        schedule()
      }
      const candidate = direct({
        onTransportOpen: () => {},
        onAuthenticating: () => {},
        onText: () => {},
        onBinary: () => {},
        onAnswer: () => {},
        onClosed: failed,
        onAuthenticated: () => {
          if (closed || settled) {
            return
          }
          settled = true
          if (!confirmed) {
            confirmed = true
            stopProbe()
            schedule()
            return
          }
          close()
          events.onClosed(
            new RemoteRuntimeClientError(
              'remote_runtime_unavailable',
              'Local connection restored.'
            ),
            'socket_close'
          )
        }
      })
      if (!candidate.ok) {
        failed()
        return
      }
      probe = candidate.channel
      deadline = setTimeout(failed, 1500)
    }
    const fallback = () => {
      if (closed || usingRelay || ready) {
        return
      }
      usingRelay = true
      clearTimeout(deadline)
      active?.close()
      const opened = relay({
        ...events,
        onAuthenticated: () => {
          if (!closed && !ready) {
            ready = true
            events.onAuthenticated()
            schedule()
          }
        },
        onClosed: (...args) => {
          if (!closed) {
            close()
            events.onClosed(...args)
          }
        }
      })
      if (!opened.ok) {
        close()
        events.onClosed(opened.error, 'socket_error')
        return
      }
      active = opened.channel
    }
    const local = direct({
      ...events,
      onAuthenticated: () => {
        if (!closed && !usingRelay) {
          clearTimeout(deadline)
          ready = true
          events.onAuthenticated()
        }
      },
      onClosed: (error, cause, details) => {
        if (closed || usingRelay) {
          return
        }
        if (!ready && error.code !== 'unauthorized') {
          fallback()
          return
        }
        close()
        events.onClosed(error, cause, details)
      }
    })
    if (!local.ok) {
      if (local.error.code === 'unauthorized') {
        return local
      }
      queueMicrotask(fallback)
    } else {
      active = local.channel
      deadline = setTimeout(fallback, 1200)
    }
    return {
      ok: true,
      channel: {
        state: () => (closed ? 'closed' : (active?.state() ?? 'connecting')),
        sendText: (value) => ready && !closed && !!active?.sendText(value),
        sendBinary: (value) => ready && !closed && !!active?.sendBinary(value),
        close
      }
    }
  }
}
