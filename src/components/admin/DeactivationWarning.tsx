import { useTranslation } from 'react-i18next'

const ROWS = [
  ['openShifts', 'admin.deactivation.openShifts'],
  ['openBills', 'admin.deactivation.openBills'],
  ['incomingTransfers', 'admin.deactivation.incomingTransfers'],
  ['stockedSkus', 'admin.deactivation.stockedSkus'],
] as const

export interface DeactivationWarningProps {
  /** Undefined while the counts load; zero counts are not listed. */
  counts: Partial<Record<(typeof ROWS)[number][0], number>> | undefined
}

export function DeactivationWarning({ counts }: DeactivationWarningProps) {
  const { t } = useTranslation()
  const lines = ROWS.filter(([field]) => (counts?.[field] ?? 0) > 0)
  return (
    <div
      role="status"
      className="rounded-control border border-warning-solid bg-warning-soft p-3 text-body-sm text-warning-ink"
    >
      <p>{t('admin.deactivation.intro')}</p>
      {lines.length > 0 ? (
        <ul className="mt-1 list-disc pl-5">
          {lines.map(([field, key]) => (
            <li key={field}>{t(key, { count: counts![field]! })}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
