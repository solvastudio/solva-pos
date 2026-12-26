import '@tanstack/react-start/server-only'
import { parseQty } from '~/lib/kernel'
import { and, eq, sql } from 'drizzle-orm'
import { AppError } from '~/server/error-classify'
import { type TenantTx } from '~/server/db'
import { type GrDiscountType } from '../domain/gr-costs'
import { goodsReceiptCharge as grChargeTable, goodsReceiptLine as grLineTable } from './schema'

/** Header lock and line loaders used by several goods receipt operations. */

/** Empty strings become null; a "no invoice" reason clears the invoice number. */
export const ZERO_QTY = parseQty('0')

export function normalizeInvoice(input: { supplierRef?: string | null; noInvoiceReason?: string | null }) {
  const reason = input.noInvoiceReason?.trim() ? input.noInvoiceReason.trim() : null
  const ref = reason ? null : input.supplierRef?.trim() ? input.supplierRef.trim() : null
  return { supplierRef: ref, noInvoiceReason: reason }
}

interface LockedGrHead {
  readonly id: string
  readonly outletId: string
  readonly status: string
  readonly docNo: string
  readonly businessDate: string
  readonly supplierId: string
  readonly supplierRef: string | null
  readonly noInvoiceReason: string | null
  readonly supplierInvoiceDate: string | null
  readonly note: string | null
}

export async function lockGr(tx: TenantTx, tenantId: string, id: string): Promise<LockedGrHead> {
  const res = await tx.execute<{
    id: string
    outlet_id: string
    status: string
    doc_no: string
    business_date: string
    supplier_id: string
    supplier_ref: string | null
    no_invoice_reason: string | null
    supplier_invoice_date: string | null
    note: string | null
  }>(sql`
    SELECT id, outlet_id, status, doc_no, business_date::text AS business_date,
           supplier_id, supplier_ref, no_invoice_reason,
           supplier_invoice_date::text AS supplier_invoice_date, note
    FROM goods_receipt
    WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
    FOR UPDATE
  `)
  const r = res.rows[0]
  if (!r) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.docNotFound')
  return {
    id: r.id,
    outletId: r.outlet_id,
    status: r.status,
    docNo: r.doc_no,
    businessDate: r.business_date,
    supplierId: r.supplier_id,
    supplierRef: r.supplier_ref,
    noInvoiceReason: r.no_invoice_reason,
    supplierInvoiceDate: r.supplier_invoice_date,
    note: r.note,
  }
}

interface StoredGrLineRow {
  readonly id: string
  readonly lineNo: number
  readonly skuId: string
  readonly uomId: string
  readonly qty: string
  readonly qtyBonus: string
  readonly conversionFactor: string
  readonly qtyBase: string
  readonly qtyBonusBase: string
  readonly unitCost: number | null
  readonly lineValueInput: number | null
  readonly lineValue: number
  readonly discountType: 'PERCENT' | 'NOMINAL' | null
  readonly discountPct: string | null
  readonly discountInput: number | null
  readonly lineDiscount: number
  readonly lineNet: number
  readonly docDiscountAllocInput: number | null
  readonly docDiscountAlloc: number
  readonly chargeAlloc: number
  readonly taxable: boolean
  readonly ppnAlloc: number
  readonly costValue: number
}

export async function loadLines(tx: TenantTx, tenantId: string, grId: string): Promise<StoredGrLineRow[]> {
  const rows = await tx
    .select()
    .from(grLineTable)
    .where(and(eq(grLineTable.tenantId, tenantId), eq(grLineTable.goodsReceiptId, grId)))
    .orderBy(grLineTable.lineNo)
  return rows.map((r) => ({
    id: r.id,
    lineNo: r.lineNo,
    skuId: r.skuId,
    uomId: r.uomId,
    qty: r.qty,
    qtyBonus: r.qtyBonus,
    conversionFactor: r.conversionFactor,
    qtyBase: r.qtyBase,
    qtyBonusBase: r.qtyBonusBase,
    unitCost: r.unitCost,
    lineValueInput: r.lineValueInput,
    lineValue: r.lineValue,
    discountType: (r.discountType as GrDiscountType | null) ?? null,
    discountPct: r.discountPct,
    discountInput: r.discountInput,
    lineDiscount: r.lineDiscount,
    lineNet: r.lineNet,
    docDiscountAllocInput: r.docDiscountAllocInput,
    docDiscountAlloc: r.docDiscountAlloc,
    chargeAlloc: r.chargeAlloc,
    taxable: r.taxable,
    ppnAlloc: r.ppnAlloc,
    costValue: r.costValue,
  }))
}

export async function loadCharges(
  tx: TenantTx,
  tenantId: string,
  grId: string,
): Promise<Array<{ readonly lineNo: number; readonly label: string; readonly amount: number }>> {
  const rows = await tx
    .select({
      lineNo: grChargeTable.lineNo,
      label: grChargeTable.label,
      amount: grChargeTable.amount,
    })
    .from(grChargeTable)
    .where(and(eq(grChargeTable.tenantId, tenantId), eq(grChargeTable.goodsReceiptId, grId)))
    .orderBy(grChargeTable.lineNo)
  return rows
}

export async function loadLineLabels(
  tx: TenantTx,
  tenantId: string,
  grId: string,
): Promise<Map<string, { skuCode: string; productName: string; uomCode: string }>> {
  const res = await tx.execute<{ id: string; sku_code: string; product_name: string; uom_code: string }>(sql`
    SELECT l.id, s.sku_code, p.name AS product_name, u.code AS uom_code
    FROM goods_receipt_line l
    JOIN sku s ON s.tenant_id = l.tenant_id AND s.id = l.sku_id
    JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
    JOIN uom u ON u.tenant_id = l.tenant_id AND u.id = l.uom_id
    WHERE l.tenant_id = ${tenantId}::uuid AND l.goods_receipt_id = ${grId}::uuid`)
  return new Map(res.rows.map((r) => [r.id, { skuCode: r.sku_code, productName: r.product_name, uomCode: r.uom_code }]))
}
