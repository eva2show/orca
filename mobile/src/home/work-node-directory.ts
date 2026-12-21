import { Alert, Linking } from 'react-native'
import { useMobileTranslation } from '../i18n/use-mobile-translation'

function directoryUrl(): string | null {
  const origin = process.env.EXPO_PUBLIC_WORK_NODE_ORIGIN
  if (!origin) {
    return null
  }
  try {
    const url = new URL(origin)
    return url.protocol === 'https:' && url.origin === origin ? `${origin}/#work` : null
  } catch {
    return null
  }
}

const directory = directoryUrl()

export function useWorkNodeDirectory() {
  const t = useMobileTranslation()
  if (!directory) {
    return null
  }
  const label = t('home.screen.workNodes', 'My work computers')
  return {
    label,
    onPress: () => {
      void Linking.openURL(directory).catch(() =>
        Alert.alert(label, t('home.screen.tryAgain', 'Please try again.'))
      )
    }
  }
}
