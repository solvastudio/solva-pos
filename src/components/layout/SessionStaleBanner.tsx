import { useTranslation } from 'react-i18next'
import { WifiOff } from '~/components/ui/icons'

export function SessionStaleBanner() {
  const { t } = useTranslation()

  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-line bg-warning-soft px-4 py-2 text-caption font-medium text-warning-ink"
    >
      <WifiOff className="size-4 shrink-0" aria-hidden="true" />
      <span>{t('admin.shell.sessionStale')}</span>
    </div>
  )
}
