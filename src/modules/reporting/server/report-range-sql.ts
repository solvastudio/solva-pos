import { sql, type SQL } from 'drizzle-orm'
import type { OutletDateRange } from '~/lib/contracts/report-range'

const SAFE_ALIAS = /^[a-z_][a-z0-9_]*$/

/**
 * SQL predicate that keeps the rows of table alias `alias` (which has `outlet_id` and `business_date`)
 * whose business date lies in the range of ITS OWN outlet.
 * - no ranges: `FALSE` (no outlets, no rows);
 * - one common range: a plain `BETWEEN` (same query plan as before);
 * - different ranges: an `EXISTS` over a `VALUES` list with one range per outlet.
 */
export function reportDateRangeSql(alias: string, ranges: readonly OutletDateRange[]): SQL {
  if (!SAFE_ALIAS.test(alias)) throw new Error(`Unsafe SQL alias: "${alias}"`)
  const first = ranges[0]
  if (!first) return sql`FALSE`

  const dateCol = sql.raw(`${alias}.business_date`)
  const outletCol = sql.raw(`${alias}.outlet_id`)

  if (ranges.every((r) => r.from === first.from && r.to === first.to)) {
    return sql`${dateCol} BETWEEN ${first.from}::date AND ${first.to}::date`
  }

  const values = sql.join(
    ranges.map((r) => sql`(${r.outletId}::uuid, ${r.from}::date, ${r.to}::date)`),
    sql`, `,
  )
  return sql`EXISTS (
    SELECT 1 FROM (VALUES ${values}) AS rg(outlet_id, d_from, d_to)
    WHERE rg.outlet_id = ${outletCol} AND ${dateCol} BETWEEN rg.d_from AND rg.d_to
  )`
}
