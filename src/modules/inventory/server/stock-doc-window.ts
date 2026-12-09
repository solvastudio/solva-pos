import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { businessDate, type OutletTimezone } from '~/lib/kernel'
import type { TenantTx } from '~/server/db'
import type { DocDateWindow } from '~/lib/contracts/inventory'
import { defaultDocWindow } from './stock-doc-list'

/**
 * Date window of a document list. Explicit `dateFrom`/`dateTo` are used as given. Otherwise the window is
 * the default one (30 business days) ending on the latest current business date of the outlets the list
 * covers: the filtered outlet, or every outlet in `scope` (all tenant outlets when `scope` is null).
 */
export async function resolveDocDateWindow(
  tx: TenantTx,
  tenantId: string,
  scope: readonly string[] | null,
  query: { readonly outletId?: string; readonly dateFrom?: string; readonly dateTo?: string },
  nowIso: string,
): Promise<DocDateWindow> {
  if (query.dateFrom !== undefined && query.dateTo !== undefined) {
    return { dateFrom: query.dateFrom, dateTo: query.dateTo, defaulted: false }
  }
  const ids = query.outletId ? [query.outletId] : scope
  const idFilter =
    ids === null
      ? sql``
      : sql`AND id IN (${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`
  const res = await tx.execute<{ timezone: string; day_cutoff_time: string }>(sql`
    SELECT timezone, day_cutoff_time::text AS day_cutoff_time
    FROM outlet
    WHERE tenant_id = ${tenantId}::uuid ${idFilter}
  `)
  const today = res.rows.map((r) => businessDate(nowIso, r.timezone as OutletTimezone, r.day_cutoff_time.slice(0, 5)))
  return defaultDocWindow(today, nowIso.slice(0, 10))
}
