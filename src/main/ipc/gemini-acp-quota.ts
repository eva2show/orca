import { ipcMain } from 'electron'
import { isFullTrustUIRenderer } from './ui'
import { geminiAcpQuota } from '../antigravity/standalone-quota'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
export function registerGeminiAcpQuota() {
  ipcMain.handle('app:geminiAcpQuota', (event) => {
    if (
      !isFullTrustUIRenderer(event.sender) ||
      process.env.ORCA_DEV_INSTANCE_LABEL !== 'neo' ||
      !process.env.ORCA_ANTIGRAVITY_ACP_SERVER
    ) {
      return null
    }
    return geminiAcpQuota(getProfileUserDataPath())
  })
}
