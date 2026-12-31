import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '@renderer/components/base/toast'

const NOTICE_DURATION_MS = 10000

export function useCoreRestartFailedNotice(): void {
  const { t } = useTranslation()

  useEffect(() => {
    const unsubscribe = window.electron.ipcRenderer.on('coreRestartFailed', (_event, payload) => {
      const raw =
        payload && typeof payload === 'object' && 'message' in payload
          ? (payload as { message?: unknown }).message
          : undefined
      const error =
        typeof raw === 'string' && raw.trim() ? raw : t('core.restartFailed.unknownError')
      toast.warning(
        t('core.restartFailed.notice', { error }),
        t('core.restartFailed.title'),
        NOTICE_DURATION_MS
      )
    })
    return unsubscribe
  }, [t])
}
