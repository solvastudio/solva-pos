import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { GR_PRICE_WARNING_FLAG, GR_PRICE_WARNING_FLAG_KEY, resolveFlag, resolveIntParam } from '~/lib/feature-flags'
import { cmpQty, parseQty, subMoney, toMoney, type Money, type Qty } from '~/lib/kernel'
import { findFeatureFlagByKey } from '~/modules/identity/public'
import type { TenantTx } from '~/server/db'
import { ZERO_QTY } from '../domain/costing'
import { deviationPct, exceedsThreshold, formatPct, formatUnitPrice, type UnitPrice } from '../domain/price-deviation'
import type { GrWarning } from './gr.service'

export interface PriceCheckLine {
  readonly skuId: string
  readonly lineNet: Money
  readonly docDiscountAlloc: Money
  readonly qtyBase: Qty
}

/** Non-blocking GR price deviation warnings (BR-STK-038). */
export async function buildPriceWarnings(
  tx: TenantTx,
  input: {
    readonly tenantId: string
    readonly outletId: string
    readonly lines: readonly PriceCheckLine[]
    readonly canViewCost: boolean
    readonly labels: ReadonlyMap<string, string>
  },
): Promise<GrWarning[]> {
  const row = await findFeatureFlagByKey(tx, input.tenantId, GR_PRICE_WARNING_FLAG_KEY)
  const state = row ? { enabled: row.enabled, deleted: row.deletedAt !== null } : undefined
  if (!resolveFlag(GR_PRICE_WARNING_FLAG, state)) return []

  const threshold = resolveIntParam(
    GR_PRICE_WARNING_FLAG,
    'threshold_pct',
    row && row.deletedAt === null ? row.params : null,
  )
  const priced = input.lines.filter((l) => cmpQty(l.qtyBase, ZERO_QTY) > 0)
  if (priced.length === 0) return []

  const skuIds = [...new Set(priced.map((l) => l.skuId))]
  const skuList = sql.join(
    skuIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )

  const lastRes = await tx.execute<{ sku_id: string; value: string | number; qty: string }>(sql`
    WITH last_gr AS (
      SELECT DISTINCT ON (l.sku_id) l.sku_id, g.id AS gr_id
      FROM goods_receipt g
      JOIN goods_receipt_line l ON l.tenant_id = g.tenant_id AND l.goods_receipt_id = g.id
      WHERE g.tenant_id = ${input.tenantId}::uuid
        AND g.outlet_id = ${input.outletId}::uuid
        AND g.status = 'POSTED'
        AND l.qty_base > 0
        -- An opening balance line without a price must not hide an earlier real purchase.
        AND (g.kind = 'PURCHASE' OR l.line_net > 0)
        AND l.sku_id IN (${skuList})
      ORDER BY l.sku_id, g.posted_at DESC, g.id DESC
    )
    SELECT lg.sku_id, sum(l.line_net - l.doc_discount_alloc)::bigint AS value, sum(l.qty_base)::text AS qty
    FROM last_gr lg
    JOIN goods_receipt_line l ON l.tenant_id = ${input.tenantId}::uuid
      AND l.goods_receipt_id = lg.gr_id
      AND l.sku_id = lg.sku_id
      AND l.qty_base > 0
    GROUP BY lg.sku_id
  `)
  const last = new Map<string, UnitPrice>(
    lastRes.rows.map((r) => [r.sku_id, { value: toMoney(Number(r.value)), qty: parseQty(r.qty) }]),
  )

  const avgRes = await tx.execute<{ sku_id: string; inventory_value: string | number; qty: string; cost_estimated: boolean }>(sql`
    SELECT sku_id, inventory_value, qty::text AS qty, cost_estimated
    FROM stock_balance
    WHERE tenant_id = ${input.tenantId}::uuid
      AND outlet_id = ${input.outletId}::uuid
      AND sku_id IN (${skuList})
      AND qty > 0
      AND inventory_value > 0
  `)
  const avg = new Map<string, UnitPrice>(
    avgRes.rows.map((r) => [r.sku_id, { value: toMoney(Number(r.inventory_value)), qty: parseQty(r.qty) }]),
  )
  const estimated = new Set(avgRes.rows.filter((r) => r.cost_estimated).map((r) => r.sku_id))

  const warnings: GrWarning[] = []
  for (const l of priced) {
    const next: UnitPrice = { value: subMoney(l.lineNet, l.docDiscountAlloc), qty: l.qtyBase }
    const item = input.labels.get(l.skuId) ?? l.skuId
    const hits: { key: string; cmp: UnitPrice; pct: string }[] = []
    for (const [key, cmp] of [
      ['admin.stock.warn.priceVsLast', last.get(l.skuId)],
      [
        estimated.has(l.skuId) ? 'admin.stock.warn.priceVsAvgEstimate' : 'admin.stock.warn.priceVsAvg',
        avg.get(l.skuId),
      ],
    ] as [string, UnitPrice | undefined][]) {
      if (!cmp) continue
      const pct = deviationPct(next, cmp)
      if (pct && exceedsThreshold(pct, threshold)) hits.push({ key, cmp, pct: formatPct(pct) })
    }
    if (hits.length === 0) continue
    if (!input.canViewCost) {
      warnings.push({ key: 'admin.stock.warn.priceDeviationHidden', params: { item } })
      continue
    }
    for (const h of hits) {
      warnings.push({ key: h.key, params: { item, pct: h.pct, price: formatUnitPrice(h.cmp) } })
    }
  }
  return warnings
}
