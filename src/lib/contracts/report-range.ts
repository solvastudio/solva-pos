/** Number of business days in the default report range, ending on the outlet's current business date. */
export const DEFAULT_REPORT_RANGE_DAYS = 7

/** Allowed report bucket groupings. */
export const REPORT_GROUP_BY = ['DAY', 'WEEK', 'MONTH'] as const
export type ReportGroupBy = (typeof REPORT_GROUP_BY)[number]

/** Maximum inclusive calendar-day span accepted by report queries. */
export const REPORT_MAX_RANGE_DAYS = 366

const YMD = /^\d{4}-\d{2}-\d{2}$/

export interface DateRange {
  readonly from: string
  readonly to: string
}

/** A date range that applies to one outlet (each outlet has its own business date). */
export interface OutletDateRange extends DateRange {
  readonly outletId: string
}

/**
 * The range a report actually used. `single` when every outlet used the same range; `perOutlet`
 * when outlets in different time zones (or with different day cut-offs) resolved to different ranges.
 */
export type EffectiveReportRange =
  | ({ readonly kind: 'single' } & DateRange)
  | { readonly kind: 'perOutlet'; readonly items: readonly OutletDateRange[] }

/** Adds `deltaDays` (may be negative) to a `YYYY-MM-DD` calendar date. Pure UTC date arithmetic. */
export function shiftYmd(ymd: string, deltaDays: number): string {
  if (!YMD.test(ymd)) throw new RangeError(`Invalid date: "${ymd}"`)
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number]
  const start = new Date(Date.UTC(y, m - 1, d))
  if (start.toISOString().slice(0, 10) !== ymd) throw new RangeError(`Invalid calendar date: "${ymd}"`)
  return new Date(start.getTime() + deltaDays * 86_400_000).toISOString().slice(0, 10)
}

/** The `days` business days ending on `toYmd` (inclusive): from = toYmd - (days - 1). */
export function defaultRangeEndingAt(
  toYmd: string,
  days: number = DEFAULT_REPORT_RANGE_DAYS,
): DateRange {
  if (!Number.isInteger(days) || days < 1) throw new RangeError(`Invalid day count: ${days}`)
  return { from: shiftYmd(toYmd, -(days - 1)), to: toYmd }
}

/** The same explicit range for every outlet. */
export function explicitRanges(
  outletIds: readonly string[],
  from: string,
  to: string,
): OutletDateRange[] {
  return outletIds.map((outletId) => ({ outletId, from, to }))
}

/** Collapses per-outlet ranges: `single` when they are all equal, otherwise `perOutlet`. No outlets gives an empty `perOutlet`. */
export function summarizeRanges(ranges: readonly OutletDateRange[]): EffectiveReportRange {
  const first = ranges[0]
  if (!first) return { kind: 'perOutlet', items: [] }
  const same = ranges.every((r) => r.from === first.from && r.to === first.to)
  return same
    ? { kind: 'single', from: first.from, to: first.to }
    : { kind: 'perOutlet', items: ranges }
}

/** The earliest `from` and latest `to` of a range (for file names and headers), or `null` when there is no outlet. */
export function rangeBounds(range: EffectiveReportRange): DateRange | null {
  if (range.kind === 'single') return { from: range.from, to: range.to }
  if (range.items.length === 0) return null
  let from = range.items[0]!.from
  let to = range.items[0]!.to
  for (const item of range.items) {
    if (item.from < from) from = item.from
    if (item.to > to) to = item.to
  }
  return { from, to }
}
