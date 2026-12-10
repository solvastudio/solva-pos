import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { addQty, parseQty, subQty, toMoney, type Money, type Qty } from '~/lib/kernel'
import { AppError } from '~/server/error-classify'
import type { TenantTx } from '~/server/db'
import type { GrLineNetState } from '../domain/fifo-semu'

export interface PostedGrHeader {
  readonly id: string
  readonly outletId: string
  readonly docNo: string
  readonly kind: string
  readonly isPkp: boolean
  readonly supplierIsPkp: boolean
  readonly supplierId: string
}

/** Locks a goods receipt row `FOR UPDATE` and requires it to be POSTED (BR-STK-039/041). */
export async function lockPostedGr(tx: TenantTx, tenantId: string, grId: string): Promise<PostedGrHeader> {
  const res = await tx.execute<{
    id: string
    outlet_id: string
    doc_no: string
    kind: string
    status: string
    is_pkp: boolean | null
    supplier_is_pkp: boolean | null
    supplier_id: string
  }>(sql`
    SELECT id, outlet_id, doc_no, kind, status, is_pkp, supplier_is_pkp, supplier_id FROM goods_receipt
    WHERE tenant_id = ${tenantId}::uuid AND id = ${grId}::uuid
    FOR UPDATE`)
  const r = res.rows[0]
  if (!r) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.docNotFound')
  if (r.status !== 'POSTED' || r.is_pkp === null) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.grNotPosted')
  return {
    id: r.id,
    outletId: r.outlet_id,
    docNo: r.doc_no,
    kind: r.kind,
    isPkp: r.is_pkp,
    supplierIsPkp: r.supplier_is_pkp === true,
    supplierId: r.supplier_id,
  }
}

export interface GrLineWithState {
  readonly id: string
  readonly lineNo: number
  readonly skuId: string
  readonly skuCode: string
  readonly productName: string
  readonly uomId: string
  readonly uomCode: string
  readonly baseUomCode: string
  readonly conversionFactor: Qty
  readonly qty: Qty
  readonly qtyBonus: Qty
  readonly qtyBase: Qty
  readonly lineNet: Money
  readonly docDiscountAlloc: Money
  readonly taxable: boolean
  readonly state: GrLineNetState
}

/**
 * Lines of one goods receipt with their net state (BR-HPP-012): original values plus POSTED GR adjustments minus POSTED purchase returns.
 */
export async function loadGrLineStates(tx: TenantTx, tenantId: string, grId: string): Promise<GrLineWithState[]> {
  const res = await tx.execute<{
    id: string
    line_no: number
    sku_id: string
    sku_code: string
    product_name: string
    uom_id: string
    uom_code: string
    base_uom_code: string
    conversion_factor: string
    qty: string
    qty_bonus: string
    qty_base: string
    qty_bonus_base: string
    line_net: string | number
    doc_discount_alloc: string | number
    taxable: boolean
    cost_value: string | number
    ppn_alloc: string | number
    gra_qty_base: string
    gra_cost: string | number
    gra_ppn: string | number
    grr_qty_base: string
    grr_cost: string | number
    grr_ppn: string | number
  }>(sql`
    SELECT l.id, l.line_no, l.sku_id, s.sku_code, p.name AS product_name, l.uom_id, u.code AS uom_code, bu.code AS base_uom_code,
           l.conversion_factor::text AS conversion_factor,
           l.qty::text AS qty, l.qty_bonus::text AS qty_bonus, l.qty_base::text AS qty_base,
           l.qty_bonus_base::text AS qty_bonus_base, l.line_net, l.doc_discount_alloc, l.taxable,
           l.cost_value, l.ppn_alloc,
           COALESCE(a.qty_base, 0)::text AS gra_qty_base, COALESCE(a.cost, 0) AS gra_cost, COALESCE(a.ppn, 0) AS gra_ppn,
           COALESCE(r.qty_base, 0)::text AS grr_qty_base, COALESCE(r.cost, 0) AS grr_cost, COALESCE(r.ppn, 0) AS grr_ppn
    FROM goods_receipt_line l
    JOIN uom u ON u.tenant_id = l.tenant_id AND u.id = l.uom_id
    JOIN sku s ON s.tenant_id = l.tenant_id AND s.id = l.sku_id
    JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
    JOIN uom bu ON bu.tenant_id = p.tenant_id AND bu.id = p.base_uom_id
    LEFT JOIN LATERAL (
      SELECT sum(al.qty_delta_base) AS qty_base, sum(al.cost_delta) AS cost, sum(al.ppn_delta) AS ppn
      FROM gr_adjustment_line al
      JOIN gr_adjustment ad ON ad.tenant_id = al.tenant_id AND ad.id = al.gr_adjustment_id
      WHERE al.tenant_id = l.tenant_id AND al.gr_line_id = l.id AND ad.status = 'POSTED'
    ) a ON true
    LEFT JOIN LATERAL (
      SELECT sum(rl.qty_base) AS qty_base, sum(rl.cost_value) AS cost, sum(rl.ppn_alloc) AS ppn
      FROM purchase_return_line rl
      JOIN purchase_return pr ON pr.tenant_id = rl.tenant_id AND pr.id = rl.purchase_return_id
      WHERE rl.tenant_id = l.tenant_id AND rl.gr_line_id = l.id AND pr.status = 'POSTED'
    ) r ON true
    WHERE l.tenant_id = ${tenantId}::uuid AND l.goods_receipt_id = ${grId}::uuid
    ORDER BY l.line_no`)
  return res.rows.map((r) => {
    const original = addQty(parseQty(r.qty_base), parseQty(r.qty_bonus_base))
    return {
      id: r.id,
      lineNo: Number(r.line_no),
      skuId: r.sku_id,
      skuCode: r.sku_code,
      productName: r.product_name,
      uomId: r.uom_id,
      uomCode: r.uom_code,
      baseUomCode: r.base_uom_code,
      conversionFactor: parseQty(r.conversion_factor),
      qty: parseQty(r.qty),
      qtyBonus: parseQty(r.qty_bonus),
      qtyBase: parseQty(r.qty_base),
      lineNet: toMoney(Number(r.line_net)),
      docDiscountAlloc: toMoney(Number(r.doc_discount_alloc)),
      taxable: r.taxable,
      state: {
        netQtyBase: subQty(addQty(original, parseQty(r.gra_qty_base)), parseQty(r.grr_qty_base)),
        netCostValue: toMoney(Number(r.cost_value) + Number(r.gra_cost) - Number(r.grr_cost)),
        netPpn: toMoney(Number(r.ppn_alloc) + Number(r.gra_ppn) - Number(r.grr_ppn)),
      },
    }
  })
}

/** Ids of every GR adjustment line (any status) per referenced GR line (pseudo-FIFO exclusion, BR-HPP-009). */
export async function listGraLineIdsByGrLine(
  tx: TenantTx,
  tenantId: string,
  grLineIds: readonly string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  const unique = [...new Set(grLineIds)]
  if (unique.length === 0) return out
  const res = await tx.execute<{ gr_line_id: string; id: string }>(sql`
    SELECT gr_line_id, id FROM gr_adjustment_line
    WHERE tenant_id = ${tenantId}::uuid
      AND gr_line_id IN (${sql.join(unique.map((id) => sql`${id}::uuid`), sql`, `)})`)
  for (const r of res.rows) {
    const ids = out.get(r.gr_line_id)
    if (ids) ids.push(r.id)
    else out.set(r.gr_line_id, [r.id])
  }
  return out
}
