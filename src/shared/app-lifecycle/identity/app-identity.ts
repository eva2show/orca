export const DESKTOP_DISPLAY_NAME = 'neo'

export type AppIdentity = {
  name: string
  isDev: boolean
  devLabel: string | null
  devBranch: string | null
  devWorktreeName: string | null
  devRepoRoot: string | null
  dockBadgeLabel: string | null
}

export function desktopBrand(label: string): string {
  return label.replace(/\borca\b/gi, DESKTOP_DISPLAY_NAME)
}
