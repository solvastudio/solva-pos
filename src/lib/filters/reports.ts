import { z } from 'zod'
import { REPORT_GROUP_BY, REPORT_MAX_RANGE_DAYS } from '~/lib/contracts/report-range'

const YMD = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 86_400_000

/** UTC milliseconds of a real calendar date `YYYY-MM-DD`, or null when it is malformed or impossible. */
function dateMs(value: string): number | null {
  if (!YMD.test(value)) return null
  const ms = Date.parse(`${value}T00:00:00Z`)
  if (Number.isNaN(ms)) return null
  return new Date(ms).toISOString().slice(0, 10) === value ? ms : null
}

function cleanDate(val: unknown): string | undefined {
  return typeof val === 'string' && dateMs(val) !== null ? val : undefined
}

/** True when both dates are real, ordered, and span at most `REPORT_MAX_RANGE_DAYS` days. */
function isUsableRange(from: string, to: string): boolean {
  const fromMs = dateMs(from)
  const toMs = dateMs(to)
  if (fromMs === null || toMs === null || fromMs > toMs) return false
  return Math.round((toMs - fromMs) / DAY_MS) + 1 <= REPORT_MAX_RANGE_DAYS
}

/** Keeps `from`/`to` only when they form a usable range; otherwise drops both (the server then uses its default). */
export function dropUnusableRange<T extends { from?: string; to?: string }>(value: T): T {
  if (value.from !== undefined && value.to !== undefined && isUsableRange(value.from, value.to)) return value
  return { ...value, from: undefined, to: undefined }
}

/** Zod shape of the optional `from`/`to` search params; compose it into a page schema, then apply `dropUnusableRange`. */
export const reportRangeShape = {
  from: z.preprocess(cleanDate, z.string().optional()),
  to: z.preprocess(cleanDate, z.string().optional()),
}

const groupByValues = REPORT_GROUP_BY

/** Search of `reports/sales`: optional date range (both or neither) and the grouping. */
export const salesReportSearchSchema = z
  .object({
    ...reportRangeShape,
    groupBy: z
      .preprocess(
        (v) => ((groupByValues as readonly unknown[]).includes(v) ? v : 'DAY'),
        z.enum(groupByValues),
      )
      .default('DAY'),
  })
  .transform(dropUnusableRange)

/** Search of `reports/shifts`: optional date range (both or neither). */
export const shiftsReportSearchSchema = z.object(reportRangeShape).transform(dropUnusableRange)

/** Search of `reports/purchases`: optional date range (both or neither) and the summary grouping. */
export const purchasesReportSearchSchema = z
  .object({
    ...reportRangeShape,
    by: z
      .preprocess((v) => (v === 'SKU' ? 'SKU' : 'SUPPLIER'), z.enum(['SUPPLIER', 'SKU']))
      .default('SUPPLIER'),
  })
  .transform(dropUnusableRange)

export type SalesReportSearch = z.output<typeof salesReportSearchSchema>
export type ShiftsReportSearch = z.output<typeof shiftsReportSearchSchema>
export type PurchasesReportSearch = z.output<typeof purchasesReportSearchSchema>

export interface ReportRangeIssue {
  /** The field the message belongs to. */
  readonly field: 'from' | 'to'
  /** i18n key of the message (admin namespace). */
  readonly messageKey: string
}

/**
 * Checks the two date boxes before applying them. Both empty is fine (server default range).
 * Returns the first problem, or null.
 */
export function validateReportRangeInput(from: string, to: string): ReportRangeIssue | null {
  if (from === '' && to === '') return null
  if (from === '') return { field: 'from', messageKey: 'admin.report.rangeBothRequired' }
  if (to === '') return { field: 'to', messageKey: 'admin.report.rangeBothRequired' }
  const fromMs = dateMs(from)
  const toMs = dateMs(to)
  if (fromMs === null) return { field: 'from', messageKey: 'common.date.invalid' }
  if (toMs === null) return { field: 'to', messageKey: 'common.date.invalid' }
  if (fromMs > toMs) return { field: 'to', messageKey: 'admin.report.rangeInverted' }
  if (Math.round((toMs - fromMs) / DAY_MS) + 1 > REPORT_MAX_RANGE_DAYS) {
    return { field: 'to', messageKey: 'admin.report.rangeTooLong' }
  }
  return null
}
