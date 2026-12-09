import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import {
  defaultRangeEndingAt,
  explicitRanges,
  type OutletDateRange,
} from '~/lib/contracts/report-range'
import { businessDate, type OutletTimezone } from '~/lib/kernel'
import type { TenantTx } from '~/server/db'

/**
 * Date range of each outlet for a report. With an explicit `from`/`to` every outlet gets that range.
 * Without them each outlet gets the last 7 business days ending on ITS OWN current business date
 * (outlet time zone and day cut-off), so no single time zone has to be chosen.
 */
export async function resolveOutletRanges(
  tx: TenantTx,
  tenantId: string,
  outletIds: readonly string[],
  filter: { readonly from?: string; readonly to?: string },
  nowIso: string,
): Promise<OutletDateRange[]> {
  if (filter.from !== undefined && filter.to !== undefined) {
    return explicitRanges(outletIds, filter.from, filter.to)
  }
  if (outletIds.length === 0) return []

  const idList = sql.join(
    outletIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const res = await tx.execute<{ id: string; timezone: string; day_cutoff_time: string }>(sql`
    SELECT id, timezone, day_cutoff_time::text AS day_cutoff_time
    FROM outlet
    WHERE tenant_id = ${tenantId}::uuid AND id IN (${idList})
  `)
  const byId = new Map(res.rows.map((r) => [r.id.toLowerCase(), r]))

  const ranges: OutletDateRange[] = []
  for (const outletId of outletIds) {
    const cfg = byId.get(outletId.toLowerCase())
    if (!cfg) continue
    const today = businessDate(nowIso, cfg.timezone as OutletTimezone, cfg.day_cutoff_time.slice(0, 5))
    ranges.push({ outletId, ...defaultRangeEndingAt(today) })
  }
  return ranges
}
