export type GeminiAcpWindow = {
  label: string
  period: string
  remaining: number
  resetAt: number | null
}
export type GeminiAcpQuota = {
  checkedAt: number
  windows: GeminiAcpWindow[]
  status: 'ok' | 'signin' | 'denied' | 'unavailable' | 'network'
}
