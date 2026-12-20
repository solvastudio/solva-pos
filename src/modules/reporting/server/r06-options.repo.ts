import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import type { OutletDateRange } from '~/lib/contracts/report-range'
import { uuidList, type TenantTx } from '~/server/db'
import { reportDateRangeSql } from './report-range-sql'
import type { OptionGroupRow } from './r06-options-fold'

/** More (option, SKU) groups than this means the filter is too broad for an interactive report. */
export const OPTION_REPORT_MAX_GROUPS = 20000

export interface OptionGroupsQueryInput {
  readonly tenantId: string
  readonly outletIds: readonly string[]
  readonly ranges: readonly OutletDateRange[]
}

export async function queryOptionGroups(
  tx: TenantTx,
  input: OptionGroupsQueryInput,
): Promise<{ groups: OptionGroupRow[]; tooBroad: boolean }> {
  if (input.outletIds.length === 0) return { groups: [], tooBroad: false }
  const res = await tx.execute(sql`
    SELECT
      COALESCE(m.modifier_id::text, 'name:' || lower(m.name)) AS option_key,
      m.modifier_id AS modifier_id,
      MAX(m.name) AS option_name,
      l.sku_id AS sku_id,
      SUM(m.qty * l.qty)::text AS option_qty,
      COUNT(*)::int AS line_count,
      SUM(m.price_delta * m.qty * l.qty)::text AS delta_raw
    FROM sale_line_modifier m
    JOIN sale_line l ON l.tenant_id = m.tenant_id AND l.id = m.sale_line_id
    JOIN sale s ON s.tenant_id = l.tenant_id AND s.id = l.sale_id
    WHERE s.tenant_id = ${input.tenantId}::uuid
      AND s.status = 'PAID'
      AND ${reportDateRangeSql('s', input.ranges)}
      AND s.outlet_id IN (${uuidList(input.outletIds)})
    GROUP BY 1, 2, 4
    ORDER BY 1, 4
    LIMIT ${OPTION_REPORT_MAX_GROUPS + 1}
  `)
  const rows = res.rows as Array<{
    option_key: string
    modifier_id: string | null
    option_name: string
    sku_id: string | null
    option_qty: string
    line_count: number
    delta_raw: string
  }>
  const tooBroad = rows.length > OPTION_REPORT_MAX_GROUPS
  const kept = tooBroad ? rows.slice(0, OPTION_REPORT_MAX_GROUPS) : rows
  return {
    tooBroad,
    groups: kept.map((r) => ({
      optionKey: r.option_key,
      modifierId: r.modifier_id,
      optionName: r.option_name,
      skuId: r.sku_id,
      optionQty: r.option_qty,
      lineCount: Number(r.line_count),
      deltaRaw: r.delta_raw,
    })),
  }
}
