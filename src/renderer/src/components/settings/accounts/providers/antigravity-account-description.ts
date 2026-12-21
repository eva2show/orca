import type { useTranslate } from '@/i18n/use-translate'
type Translate = ReturnType<typeof useTranslate>
export function geminiAcpQuotaNote(t: Translate) {
  return t(
    'accounts.antigravity.geminiAcpQuota',
    'Gemini ACP uses a separate Google login. Switching agy accounts does not change its quota.'
  )
}
export function antigravityAccountDescription(
  t: Translate,
  acp: boolean,
  windowsHost: boolean,
  chats: boolean
) {
  return acp
    ? geminiAcpQuotaNote(t)
    : windowsHost
      ? t(
          'accounts.antigravity.descriptionWindows',
          'Chats and agy share Google accounts. Switching changes the host’s default agy login. Chats can also use a Gemini API key or gcloud.'
        )
      : chats
        ? t(
            'accounts.antigravity.description',
            'Chats and agy share Google accounts. Chats can also use a Gemini API key or gcloud.'
          )
        : t(
            'accounts.antigravity.terminalDescription',
            "Uses agy's own saved accounts. Switching applies to new agy sessions."
          )
}
