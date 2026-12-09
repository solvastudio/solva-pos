import { z } from 'zod'
import { backSearchShape } from '~/lib/admin-nav/back'
import { dropUnusableRange, reportRangeShape } from '~/lib/filters/reports'

export const STOCK_SCOPES = ['ALL', 'NEGATIVE', 'IN_TRANSIT'] as const
export const STOCK_AVAILABILITIES = ['ALL', 'AVAILABLE', 'UNAVAILABLE'] as const

export type StockScope = (typeof STOCK_SCOPES)[number]
export type StockAvailability = (typeof STOCK_AVAILABILITIES)[number]

/** Search of the stock overview (R-02): which rows to show. The outlet stays local state. */
export const stockOverviewSearchSchema = z.object({
  scope: z
    .preprocess(
      (v) => ((STOCK_SCOPES as readonly unknown[]).includes(v) ? v : 'ALL'),
      z.enum(STOCK_SCOPES),
    )
    .default('ALL'),
  availability: z
    .preprocess(
      (v) => ((STOCK_AVAILABILITIES as readonly unknown[]).includes(v) ? v : 'ALL'),
      z.enum(STOCK_AVAILABILITIES),
    )
    .default('ALL'),
})

export type StockOverviewSearch = z.output<typeof stockOverviewSearchSchema>

function cleanPageIndex(val: unknown): number {
  const n = typeof val === 'string' ? Number(val) : typeof val === 'number' ? val : 0
  return Number.isSafeInteger(n) && n >= 0 && n <= 10_000 ? n : 0
}

/**
 * Search of the stock card: one SKU in one outlet (both required), an optional date range (both or
 * neither), the 0-based page, and the `back` target.
 */
export const stockCardSearchSchema = z
  .object({
    outletId: z.string().uuid(),
    skuId: z.string().uuid(),
    ...reportRangeShape,
    page: z.preprocess(cleanPageIndex, z.number().int().min(0)).default(0),
    ...backSearchShape,
  })
  .transform(dropUnusableRange)

export type StockCardSearch = z.output<typeof stockCardSearchSchema>
