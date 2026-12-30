import { useTranslation } from 'react-i18next'
import { TriangleAlert } from '~/components/ui/icons'

export function InactiveUnitNotice({
  textKey,
}: {
  textKey: 'pos.shift.restrictedNotice' | 'pos.shift.inactiveOpenNotice' | 'pos.table.inactiveNewBill'
}) {
  const { t } = useTranslation()
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-card border border-warning-line bg-warning-soft px-4 py-3 text-body-sm text-warning-ink"
    >
      <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <span>{t(textKey)}</span>
    </div>
  )
}
