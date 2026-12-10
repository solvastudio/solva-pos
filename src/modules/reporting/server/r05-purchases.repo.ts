import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { summarizeRanges, type OutletDateRange } from '~/lib/contracts/report-range'
import { addMoney, subMoney, toMoney } from '~/lib/kernel'
import type { TenantTx } from '~/server/db'
import {
  REPORT_MAX_TABLE_ROWS,
  type PurchaseSummaryGroupBy,
  type PurchaseSummaryResult,
  type PurchaseSummaryRow,
  type PurchaseSummaryTotals,
} from '../shared'
import { reportDateRangeSql } from './report-range-sql'

export interface PurchaseSummaryQuery {
  readonly tenantId: string
  readonly outletIds: readonly string[]
  readonly ranges: readonly OutletDateRange[]
  readonly by: PurchaseSummaryGroupBy
}

interface RawAggRow {
  readonly key: string
  readonly name: string
  readonly code: string | null
  readonly gross: string | number | null
  readonly discount: string | number | null
  readonly charges: string | number | null
  readonly adjustments: string | number | null
  readonly ppn: string | number | null
  readonly returns: string | number | null
}

function factsCte(q: PurchaseSummaryQuery) {
  const outlets = sql.join(
    q.outletIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  return sql`
    WITH facts AS (
      SELECT g.supplier_id, l.sku_id,
             l.line_value AS gross,
             l.line_discount + l.doc_discount_alloc AS discount,
             l.charge_alloc AS charges,
             0::bigint AS adjustments,
             l.ppn_alloc AS ppn,
             0::bigint AS returns
      FROM goods_receipt g
      JOIN goods_receipt_line l ON l.tenant_id = g.tenant_id AND l.goods_receipt_id = g.id
      WHERE g.tenant_id = ${q.tenantId}::uuid AND g.status = 'POSTED' AND g.kind = 'PURCHASE'
        AND g.outlet_id IN (${outlets}) AND ${reportDateRangeSql('g', q.ranges)}
      UNION ALL
      SELECT g.supplier_id, al.sku_id,
             0::bigint, 0::bigint,
             CASE WHEN a.reason = 'BIAYA_SUSULAN' THEN al.value_delta ELSE 0 END,
             CASE WHEN a.reason = 'BIAYA_SUSULAN' THEN 0 ELSE al.value_delta + COALESCE(al.qty_value, 0) END,
             al.ppn_delta,
             0::bigint
      FROM gr_adjustment a
      JOIN gr_adjustment_line al ON al.tenant_id = a.tenant_id AND al.gr_adjustment_id = a.id
      JOIN goods_receipt g ON g.tenant_id = a.tenant_id AND g.id = a.goods_receipt_id
      WHERE a.tenant_id = ${q.tenantId}::uuid AND a.status = 'POSTED' AND g.kind = 'PURCHASE'
        AND a.outlet_id IN (${outlets}) AND ${reportDateRangeSql('a', q.ranges)}
      UNION ALL
      SELECT g.supplier_id, rl.sku_id,
             0::bigint, 0::bigint, 0::bigint, 0::bigint,
             -rl.ppn_alloc,
             COALESCE(rl.cost_value, 0)
      FROM purchase_return r
      JOIN purchase_return_line rl ON rl.tenant_id = r.tenant_id AND rl.purchase_return_id = r.id
      JOIN goods_receipt g ON g.tenant_id = r.tenant_id AND g.id = r.goods_receipt_id
      WHERE r.tenant_id = ${q.tenantId}::uuid AND r.status = 'POSTED' AND g.kind = 'PURCHASE'
        AND r.outlet_id IN (${outlets}) AND ${reportDateRangeSql('r', q.ranges)}
    )
  `
}

function computeNet(nums: {
  gross: number
  discount: number
  charges: number
  adjustments: number
  ppn: number
  returns: number
}): number {
  const afterDiscount = subMoney(toMoney(nums.gross), toMoney(nums.discount))
  const afterAdds = addMoney(
    addMoney(addMoney(afterDiscount, toMoney(nums.charges)), toMoney(nums.adjustments)),
    toMoney(nums.ppn),
  )
  return subMoney(afterAdds, toMoney(nums.returns))
}

function mapTotals(r: {
  gross: string | number | null
  discount: string | number | null
  charges: string | number | null
  adjustments: string | number | null
  ppn: string | number | null
  returns: string | number | null
} | undefined): PurchaseSummaryTotals {
  const nums = {
    gross: Number(r?.gross ?? 0),
    discount: Number(r?.discount ?? 0),
    charges: Number(r?.charges ?? 0),
    adjustments: Number(r?.adjustments ?? 0),
    ppn: Number(r?.ppn ?? 0),
    returns: Number(r?.returns ?? 0),
  }
  return { ...nums, net: computeNet(nums) }
}

/**
 * R-05 purchase summary (PRD ch. 12): posted GR, GR adjustments and purchase returns, each on its own
 * business date (BR-STK-044), grouped per supplier or per SKU.
 */
export async function queryPurchaseSummary(tx: TenantTx, q: PurchaseSummaryQuery): Promise<PurchaseSummaryResult> {
  if (q.outletIds.length === 0) {
    return {
      range: summarizeRanges(q.ranges),
      by: q.by,
      rows: [],
      totals: { gross: 0, discount: 0, charges: 0, adjustments: 0, ppn: 0, returns: 0, net: 0 },
      truncated: false,
    }
  }

  const cte = factsCte(q)
  const limit = REPORT_MAX_TABLE_ROWS + 1

  const groupRes =
    q.by === 'SUPPLIER'
      ? await tx.execute<Record<string, unknown>>(sql`
          ${cte}
          SELECT f.supplier_id AS key, s.name AS name, NULL::text AS code,
                 COALESCE(sum(f.gross), 0)::bigint AS gross,
                 COALESCE(sum(f.discount), 0)::bigint AS discount,
                 COALESCE(sum(f.charges), 0)::bigint AS charges,
                 COALESCE(sum(f.adjustments), 0)::bigint AS adjustments,
                 COALESCE(sum(f.ppn), 0)::bigint AS ppn,
                 COALESCE(sum(f.returns), 0)::bigint AS returns
          FROM facts f
          JOIN supplier s ON s.tenant_id = ${q.tenantId}::uuid AND s.id = f.supplier_id
          GROUP BY f.supplier_id, s.name
          ORDER BY s.name, f.supplier_id
          LIMIT ${limit}
        `)
      : await tx.execute<Record<string, unknown>>(sql`
          ${cte}
          SELECT f.sku_id AS key, p.name AS name, k.sku_code AS code,
                 COALESCE(sum(f.gross), 0)::bigint AS gross,
                 COALESCE(sum(f.discount), 0)::bigint AS discount,
                 COALESCE(sum(f.charges), 0)::bigint AS charges,
                 COALESCE(sum(f.adjustments), 0)::bigint AS adjustments,
                 COALESCE(sum(f.ppn), 0)::bigint AS ppn,
                 COALESCE(sum(f.returns), 0)::bigint AS returns
          FROM facts f
          JOIN sku k ON k.tenant_id = ${q.tenantId}::uuid AND k.id = f.sku_id
          JOIN product p ON p.tenant_id = k.tenant_id AND p.id = k.product_id
          GROUP BY f.sku_id, p.name, k.sku_code
          ORDER BY p.name, k.sku_code
          LIMIT ${limit}
        `)

  const totalRes = await tx.execute<Record<string, unknown>>(sql`
    ${cte}
    SELECT COALESCE(sum(gross), 0)::bigint AS gross,
           COALESCE(sum(discount), 0)::bigint AS discount,
           COALESCE(sum(charges), 0)::bigint AS charges,
           COALESCE(sum(adjustments), 0)::bigint AS adjustments,
           COALESCE(sum(ppn), 0)::bigint AS ppn,
           COALESCE(sum(returns), 0)::bigint AS returns
    FROM facts
  `)

  const rawRows = groupRes.rows as unknown as RawAggRow[]
  const truncated = rawRows.length > REPORT_MAX_TABLE_ROWS
  const sliced = truncated ? rawRows.slice(0, REPORT_MAX_TABLE_ROWS) : rawRows

  const rows: PurchaseSummaryRow[] = sliced.map((r) => {
    const nums = {
      gross: Number(r.gross ?? 0),
      discount: Number(r.discount ?? 0),
      charges: Number(r.charges ?? 0),
      adjustments: Number(r.adjustments ?? 0),
      ppn: Number(r.ppn ?? 0),
      returns: Number(r.returns ?? 0),
    }
    return {
      key: r.key,
      name: r.name,
      code: r.code,
      ...nums,
      net: computeNet(nums),
    }
  })

  return {
    range: summarizeRanges(q.ranges),
    by: q.by,
    rows,
    totals: mapTotals(totalRes.rows[0] as unknown as RawAggRow | undefined),
    truncated,
  }
}
