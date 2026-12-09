import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { formatBusinessDate } from '~/lib/kernel'
import type { EffectiveReportRange } from '~/modules/reporting/shared'
import type { ReportOutletOption } from './ReportFilters'

export interface ReportRangeNoteProps {
  /** The range the server actually used (from the report result). */
  readonly range: EffectiveReportRange
  readonly outlets: readonly ReportOutletOption[]
}

/** Tells which dates a report covers; needed because the server picks them when the filter has none. */
export function ReportRangeNote({ range, outlets }: ReportRangeNoteProps) {
  const { t } = useTranslation()
  const { locale } = useLang()

  if (range.kind === 'single') {
    return (
      <p className="text-body-sm text-ink-soft">
        {t('admin.report.rangeUsed', {
          from: formatBusinessDate(range.from, locale),
          to: formatBusinessDate(range.to, locale),
        })}
      </p>
    )
  }
  if (range.items.length === 0) return null

  return (
    <div className="text-body-sm text-ink-soft">
      <p>{t('admin.report.rangePerOutlet')}</p>
      <ul className="mt-1 list-disc pl-5">
        {range.items.map((item) => {
          const outlet = outlets.find((o) => o.id === item.outletId)
          return (
            <li key={item.outletId}>
              {t('admin.report.rangeOutletItem', {
                outlet: outlet ? `${outlet.code} — ${outlet.name}` : item.outletId,
                from: formatBusinessDate(item.from, locale),
                to: formatBusinessDate(item.to, locale),
              })}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
