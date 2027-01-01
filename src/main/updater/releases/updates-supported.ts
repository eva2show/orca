import { app } from 'electron'

/** neo builds have no release feed of their own; upstream's would replace them with Orca. */
export function updatesSupported(): boolean {
  return app.isPackaged && !app.getVersion().includes('-neo.')
}
