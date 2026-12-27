import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { CircleAlert } from '~/components/ui/icons'
import { useTenantNavigate } from '~/hooks/use-tenant-navigate'

export function StaleShiftNotice() {
  const { t } = useTranslation()
  const navigate = useTenantNavigate()

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-warning-solid bg-warning-soft p-3 text-body-sm text-warning-ink"
    >
      <div className="flex items-start gap-2">
        <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>{t('pos.shift.staleTitle')}</span>
      </div>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => void navigate({ to: '/$tenant/pos/shift/close' })}
      >
        {t('pos.closeShift.closeActionTitle')}
      </Button>
    </div>
  )
}
