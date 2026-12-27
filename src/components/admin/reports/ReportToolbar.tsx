import type { ReactNode } from 'react'
import type { useReportRangeDraft } from '~/hooks/use-report-range-draft'
import { ReportBusy } from './ReportBusy'
import { ReportFilters, type ReportFiltersProps } from './ReportFilters'

export interface ReportToolbarProps
  extends Pick<
    ReportFiltersProps,
    'outlets' | 'selectedOutletId' | 'onOutletChange' | 'groupBy' | 'showGroupBy' | 'onGroupByChange' | 'onExportCsv'
  > {
  readonly range: ReturnType<typeof useReportRangeDraft>
  readonly query: { readonly isFetching: boolean; readonly refetch: () => unknown }
  readonly exporting: boolean
  /** The server is busy with another report: show the retry banner. */
  readonly busy: boolean
  /** Extra controls between the filters and the banner. */
  readonly children?: ReactNode
}

/** Filters plus "another report is running" banner, the top of every report page. */
export function ReportToolbar({ range, query, exporting, busy, children, ...filters }: ReportToolbarProps) {
  return (
    <>
      <ReportFilters
        {...filters}
        from={range.fromDraft}
        to={range.toDraft}
        rangeErrors={range.errors}
        loading={query.isFetching || exporting}
        busy={busy}
        onFromChange={range.setFromDraft}
        onToChange={range.setToDraft}
        onResetRange={range.reset}
        onSubmit={() => {
          range.submit()
        }}
      />

      {children}

      {busy ? (
        <ReportBusy
          loading={query.isFetching}
          onRetry={() => {
            void query.refetch()
          }}
        />
      ) : null}
    </>
  )
}
