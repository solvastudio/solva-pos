import { useEffect, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { outletOptionLabel } from '~/components/admin/outlet-option-label'
import { ExportCsvButton } from '~/components/admin/ExportCsvButton'
import { Button, Card, DateInput, Field, Select } from '~/components/ui'
import type { ReportGroupBy } from '~/modules/reporting/shared'

export interface ReportOutletOption {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly isActive?: boolean
}

export interface ReportFiltersProps {
  readonly outlets: readonly ReportOutletOption[]
  readonly selectedOutletId: string
  readonly from: string
  readonly to: string
  readonly groupBy?: ReportGroupBy
  readonly showGroupBy?: boolean
  readonly loading?: boolean
  readonly busy?: boolean
  readonly onOutletChange: (outletId: string) => void
  readonly onFromChange: (from: string) => void
  readonly onToChange: (to: string) => void
  /** i18n keys of per-field date errors (see `useReportRangeDraft`). */
  readonly rangeErrors?: { readonly from?: string; readonly to?: string }
  /** Clears both dates (back to the server default range). Shown only while a date is filled. */
  readonly onResetRange?: () => void
  readonly onGroupByChange?: (groupBy: ReportGroupBy) => void
  readonly onSubmit: () => void | Promise<void>
  readonly onExportCsv?: () => void | Promise<void>
}

export function ReportFilters({
  outlets,
  selectedOutletId,
  from,
  to,
  groupBy = 'DAY',
  showGroupBy = false,
  loading = false,
  busy = false,
  onOutletChange,
  onFromChange,
  onToChange,
  rangeErrors,
  onResetRange,
  onGroupByChange,
  onSubmit,
  onExportCsv,
}: ReportFiltersProps) {
  const { t } = useTranslation()
  const idPrefix = useId()
  const fromId = `${idPrefix}-from`
  const toId = `${idPrefix}-to`

  // Move focus to the first date box with a problem (DESIGN CMP-28).
  useEffect(() => {
    const target = rangeErrors?.from ? fromId : rangeErrors?.to ? toId : null
    if (target) document.getElementById(target)?.focus()
  }, [rangeErrors, fromId, toId])

  const bothEmpty = from === '' && to === ''

  return (
    <Card className="p-4">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void onSubmit()
        }}
        className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between"
      >
        <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t('admin.report.filterOutletsLabel')} htmlFor={`${idPrefix}-outlet`}>
            <Select
              id={`${idPrefix}-outlet`}
              value={selectedOutletId}
              onValueChange={onOutletChange}
              options={[
                { value: '', label: t('admin.report.filterAllOutlets') },
                ...outlets.map((o) => ({
                  value: o.id,
                  label: outletOptionLabel(t, `${o.code} — ${o.name}`, o.isActive),
                })),
              ]}
            />
          </Field>

          <Field
            label={t('admin.report.filterFromLabel')}
            htmlFor={fromId}
            hint={bothEmpty ? t('admin.report.rangeDefaultHint') : undefined}
            error={rangeErrors?.from ? t(rangeErrors.from as never) : undefined}
          >
            <DateInput id={fromId} value={from} onChange={onFromChange} />
          </Field>

          <Field
            label={t('admin.report.filterToLabel')}
            htmlFor={toId}
            error={rangeErrors?.to ? t(rangeErrors.to as never) : undefined}
          >
            <DateInput id={toId} value={to} onChange={onToChange} />
          </Field>

          {showGroupBy && onGroupByChange ? (
            <Field label={t('admin.report.filterGroupByLabel')} htmlFor={`${idPrefix}-group`}>
              <Select
                id={`${idPrefix}-group`}
                value={groupBy}
                onValueChange={(v) => onGroupByChange(v as ReportGroupBy)}
                options={[
                  { value: 'DAY', label: t('admin.report.groupDAY') },
                  { value: 'WEEK', label: t('admin.report.groupWEEK') },
                  { value: 'MONTH', label: t('admin.report.groupMONTH') },
                ]}
              />
            </Field>
          ) : null}
        </div>

        {/* On one row, the top margin equals the field label height so the buttons line up with the inputs. */}
        <div className="flex flex-wrap items-center gap-2 lg:mt-6.5">
          {onResetRange && !bothEmpty ? (
            <Button type="button" variant="ghost" size="md" onClick={onResetRange}>
              {t('admin.report.rangeResetButton')}
            </Button>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            size="md"
            loading={loading}
            disabled={loading || busy}
          >
            {t('admin.report.showButton')}
          </Button>
          {onExportCsv ? (
            <ExportCsvButton
              loading={loading}
              disabled={loading || busy}
              onClick={() => void onExportCsv()}
            />
          ) : null}
        </div>
      </form>
    </Card>
  )
}
