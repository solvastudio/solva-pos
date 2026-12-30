import '@tanstack/react-start/server-only'
import { ZERO_QTY } from './gr-shared'
import { and, eq, sql } from 'drizzle-orm'
import { addQty, cmpQty, isUuid, mulQty, mulRound, parseQty, toMoney, type Money, type Qty } from '~/lib/kernel'
import { runtimeIdGenerator as idGen } from '~/lib/runtime-id'
import {
  assertOutletActive,
  getOutletTimezone,
  requireActorPermission,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { AppError } from '~/server/error-classify'
import { withTenant, type TenantTx } from '~/server/db'
import { computeGrCosts, GrCostError, type GrAllocModeInput, type GrCostInput, type GrCostResult, type GrDiscountType } from '../domain/gr-costs'
import { draftDocNo } from './doc-no'
import { assertActiveSupplier, assertSupplierPpnAllowed, loadOutletIsPkp, loadSkuTaxable, outletBusinessDateNow } from './gr-context.repo'
import { assertNoMenuSkus } from './menu-sku-guard'
import { buildPriceWarnings } from './price-warning.service'
import { goodsReceipt as grTable, goodsReceiptCharge as grChargeTable, goodsReceiptLine as grLineTable } from './schema'
import { loadSkuLabels } from './stock-doc-common'
import { type GrLineInput, type GrDraftInput, type GrWarning, type GrSaveResult } from './gr.types'
import { normalizeInvoice, lockGr } from './gr-shared'

function normalizeDiscount(
  type: GrDiscountType | null | undefined,
  pct: string | null | undefined,
  input: number | null | undefined,
  lineNo?: number,
): { discountType: GrDiscountType | null; discountPct: string | null; discountInput: Money | null } {
  if (type === 'PERCENT') {
    const clean = pct?.trim() ?? ''
    if (!clean) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.discountExceedsValue')
    if (Number(clean) > 100) {
      throw new AppError(
        'VALIDATION_FAILED',
        'admin.stock.err.discountExceedsValue',
        lineNo === undefined ? undefined : { params: { line: String(lineNo) } },
      )
    }
    return { discountType: 'PERCENT', discountPct: clean, discountInput: null }
  }
  if (type === 'NOMINAL') {
    return { discountType: 'NOMINAL', discountPct: null, discountInput: toMoney(input ?? 0) }
  }
  return { discountType: null, discountPct: null, discountInput: null }
}

interface DerivedGrLine {
  readonly lineNo: number
  readonly skuId: string
  readonly uomId: string
  readonly qty: Qty
  readonly qtyBonus: Qty
  readonly factor: Qty
  readonly qtyBase: Qty
  readonly qtyBonusBase: Qty
  readonly unitCost: Money | null
  readonly lineValueInput: Money | null
  readonly lineValue: Money
  readonly discountType: GrDiscountType | null
  readonly discountPct: string | null
  readonly discountInput: Money | null
  readonly taxable: boolean
  readonly manualDocDiscountAlloc: Money | null
  readonly manualChargeAlloc: Money | null
}

/** Validates and derives GR lines with bonus quantities, value fallback, and product taxable default. */
async function deriveLines(tx: TenantTx, tenantId: string, lines: readonly GrLineInput[]): Promise<DerivedGrLine[]> {
  if (lines.length === 0) {
    throw new AppError('VALIDATION_FAILED', 'admin.stock.err.docNeedsLine')
  }
  const pairs = lines.map((l) => ({ skuId: l.skuId, uomId: l.uomId }))
  const uomRes = await tx.execute<{ sku_id: string; uom_id: string; conversion_factor: string }>(sql`
    SELECT sku_id, uom_id, conversion_factor::text AS conversion_factor
    FROM sku_uom
    WHERE tenant_id = ${tenantId}::uuid
      AND (sku_id, uom_id) IN (${sql.join(
        pairs.map((p) => sql`(${p.skuId}::uuid, ${p.uomId}::uuid)`),
        sql`, `,
      )})
  `)
  const factorByKey = new Map(uomRes.rows.map((r) => [`${r.sku_id}|${r.uom_id}`, r.conversion_factor]))
  const taxableBySku = await loadSkuTaxable(
    tx,
    tenantId,
    lines.map((l) => l.skuId).filter(isUuid),
  )

  return lines.map((l, idx) => {
    const lineNo = idx + 1
    if (!isUuid(l.skuId) || !isUuid(l.uomId)) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.skuUomInvalid')
    }
    const qty = parseQty(l.qty)
    const qtyBonus = parseQty(l.qtyBonus?.trim() || '0')
    if (
      cmpQty(qty, ZERO_QTY) < 0 ||
      cmpQty(qtyBonus, ZERO_QTY) < 0 ||
      cmpQty(addQty(qty, qtyBonus), ZERO_QTY) <= 0
    ) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.qtyPositive')
    }
    const factorRaw = factorByKey.get(`${l.skuId}|${l.uomId}`)
    if (!factorRaw) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.uomNotOfSku')
    }
    const factor = parseQty(factorRaw)
    const qtyBase = mulQty(qty, factor)
    const qtyBonusBase = mulQty(qtyBonus, factor)
    const unitCost = l.unitCost === undefined || l.unitCost === null ? null : toMoney(l.unitCost)
    let lineValue: Money
    if (l.lineValue !== undefined && l.lineValue !== null) {
      lineValue = toMoney(l.lineValue)
    } else if (unitCost !== null) {
      lineValue = mulRound(unitCost, qty)
    } else if (cmpQty(qty, ZERO_QTY) === 0) {
      lineValue = toMoney(0)
    } else {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.unitCostOrValue')
    }
    if (lineValue < 0) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.lineValueNegative')
    }
    const disc = normalizeDiscount(l.discountType, l.discountPct, l.discountInput, lineNo)
    return {
      lineNo,
      skuId: l.skuId,
      uomId: l.uomId,
      qty,
      qtyBonus,
      factor,
      qtyBase,
      qtyBonusBase,
      unitCost,
      lineValueInput: l.lineValue !== undefined && l.lineValue !== null ? toMoney(l.lineValue) : null,
      lineValue,
      discountType: disc.discountType,
      discountPct: disc.discountPct,
      discountInput: disc.discountInput,
      taxable: l.taxable ?? taxableBySku.get(l.skuId) ?? true,
      manualDocDiscountAlloc: l.manualDocDiscountAlloc === null || l.manualDocDiscountAlloc === undefined ? null : toMoney(l.manualDocDiscountAlloc),
      manualChargeAlloc: l.manualChargeAlloc === null || l.manualChargeAlloc === undefined ? null : toMoney(l.manualChargeAlloc),
    }
  })
}

/** Runs the pure value chain and maps `GrCostError` to a readable validation error. */
export function computeOrThrow(input: GrCostInput): GrCostResult {
  try {
    return computeGrCosts(input)
  } catch (e) {
    if (e instanceof GrCostError) {
      throw new AppError('VALIDATION_FAILED', e.key, e.lineNo === undefined ? undefined : { params: { line: String(e.lineNo) } })
    }
    throw e
  }
}

/** Saves or updates a GR draft (DRAFT only), computing the full value chain and checking duplicate invoices. */
export async function saveGrDraft(actor: IdentityAuthActor, input: GrDraftInput): Promise<GrSaveResult> {
  requireActorPermission(actor, 'inventory.manage', { outletId: input.outletId })
  return withTenant(actor.tenantId, async (tx) => {
    await assertOutletActive(tx, actor.tenantId, input.outletId, 'admin.stock.err.outletInactive')
    const lines = await deriveLines(tx, actor.tenantId, input.lines)
    await assertNoMenuSkus(
      tx,
      actor.tenantId,
      lines.map((l) => l.skuId),
    )
    const supplier = await assertActiveSupplier(tx, actor.tenantId, input.supplierId)
    const inv = normalizeInvoice(input)
    const docDisc = normalizeDiscount(input.docDiscountType, input.docDiscountPct, input.docDiscountInput)
    const charges = (input.charges ?? []).map((c, idx) => ({
      lineNo: idx + 1,
      label: c.label.trim(),
      amount: toMoney(c.amount),
    }))
    const ppnAmount = toMoney(input.ppnAmount ?? 0)
    const pricesIncludePpn = input.pricesIncludePpn === true
    assertSupplierPpnAllowed(supplier.isPkp, ppnAmount, pricesIncludePpn)
    const allocMode: GrAllocModeInput = input.allocMode ?? 'AUTO'
    const isPkp = await loadOutletIsPkp(tx, actor.tenantId, input.outletId)

    const costs = computeOrThrow({
      isPkp,
      allocMode,
      docDiscountType: docDisc.discountType,
      docDiscountPct: docDisc.discountPct,
      docDiscountInput: docDisc.discountInput,
      chargeAmounts: charges.map((c) => c.amount),
      ppnAmount,
      pricesIncludePpn,
      lines: lines.map((l) => ({
        lineNo: l.lineNo,
        lineValue: l.lineValue,
        discountType: l.discountType,
        discountPct: l.discountPct,
        discountInput: l.discountInput,
        taxable: l.taxable,
        manualDocDiscountAlloc: allocMode === 'MANUAL' ? l.manualDocDiscountAlloc : null,
        manualChargeAlloc: allocMode === 'MANUAL' ? l.manualChargeAlloc : null,
      })),
    })

    const nowIso = new Date().toISOString()
    const bd = await outletBusinessDateNow(tx, actor.tenantId, input.outletId, nowIso)
    const supplierInvoiceDate = input.supplierInvoiceDate ?? null
    const note = input.note?.trim() ? input.note.trim() : null

    // Everything a draft save writes, whether the draft is new or already stored.
    const draft = {
      supplierId: input.supplierId,
      supplierRef: inv.supplierRef,
      noInvoiceReason: inv.noInvoiceReason,
      supplierInvoiceDate,
      note,
      docDiscountType: docDisc.discountType,
      docDiscountPct: docDisc.discountPct,
      docDiscountInput: docDisc.discountInput,
      docDiscountAmount: costs.docDiscountAmount,
      grossTotal: costs.grossTotal,
      lineDiscountTotal: costs.lineDiscountTotal,
      chargesTotal: costs.chargesTotal,
      ppnAmount: costs.ppnAmount,
      pricesIncludePpn,
      invoiceTotal: costs.invoiceTotal,
      allocMode,
      totalValue: costs.totalValue,
      businessDate: bd,
    }

    let id: string
    let docNo: string
    if (input.id) {
      const cur = await lockGr(tx, actor.tenantId, input.id)
      if (cur.status !== 'DRAFT') {
        throw new AppError('VALIDATION_FAILED', 'admin.stock.err.docAlreadyPosted')
      }
      if (input.outletId !== cur.outletId) {
        throw new AppError('VALIDATION_FAILED', 'admin.stock.err.outletInvalid')
      }
      id = cur.id
      docNo = cur.docNo
      await tx.delete(grLineTable).where(and(eq(grLineTable.tenantId, actor.tenantId), eq(grLineTable.goodsReceiptId, id)))
      await tx.delete(grChargeTable).where(and(eq(grChargeTable.tenantId, actor.tenantId), eq(grChargeTable.goodsReceiptId, id)))
      await tx
        .update(grTable)
        .set({ ...draft, updatedAt: nowIso })
        .where(and(eq(grTable.tenantId, actor.tenantId), eq(grTable.id, id)))
    } else {
      id = idGen.newId()
      docNo = draftDocNo()
      await tx.insert(grTable).values({
        id,
        tenantId: actor.tenantId,
        outletId: input.outletId,
        outletTimezone: await getOutletTimezone(tx, actor.tenantId, input.outletId),
        docNo,
        status: 'DRAFT',
        createdBy: actor.appUserId,
        ...draft,
      })
    }

    await tx.insert(grLineTable).values(
      lines.map((l, i) => {
        const c = costs.lines[i]!
        return {
          id: idGen.newId(),
          tenantId: actor.tenantId,
          goodsReceiptId: id,
          lineNo: l.lineNo,
          skuId: l.skuId,
          uomId: l.uomId,
          qty: l.qty,
          qtyBonus: l.qtyBonus,
          conversionFactor: l.factor,
          qtyBase: l.qtyBase,
          qtyBonusBase: l.qtyBonusBase,
          unitCost: l.unitCost,
          lineValueInput: l.lineValueInput,
          lineValue: c.lineValue,
          discountType: l.discountType,
          discountPct: l.discountPct,
          discountInput: l.discountInput,
          lineDiscount: c.lineDiscount,
          lineNet: c.lineNet,
          docDiscountAllocInput: allocMode === 'MANUAL' ? (l.manualDocDiscountAlloc ?? toMoney(0)) : null,
          docDiscountAlloc: c.docDiscountAlloc,
          chargeAlloc: c.chargeAlloc,
          taxable: l.taxable,
          ppnAlloc: c.ppnAlloc,
          costValue: c.costValue,
        }
      }),
    )

    if (charges.length > 0) {
      await tx.insert(grChargeTable).values(
        charges.map((c) => ({
          id: idGen.newId(),
          tenantId: actor.tenantId,
          goodsReceiptId: id,
          lineNo: c.lineNo,
          label: c.label,
          amount: c.amount,
        })),
      )
    }

    const warnings: GrWarning[] = []
    if (inv.supplierRef) {
      const dupRes = await tx.execute<{ doc_no: string }>(sql`
        SELECT doc_no FROM goods_receipt
        WHERE tenant_id = ${actor.tenantId}::uuid
          AND supplier_id = ${input.supplierId}::uuid
          AND status = 'POSTED'
          AND lower(supplier_ref) = lower(${inv.supplierRef})
          AND id <> ${id}::uuid
        ORDER BY posted_at
        LIMIT 1`)
      if (dupRes.rows[0]) {
        warnings.push({ key: 'admin.stock.warn.duplicateInvoice', params: { docNo: dupRes.rows[0].doc_no } })
      }
    }

    const labels = await loadSkuLabels(
      tx,
      actor.tenantId,
      lines.map((l) => l.skuId),
    )
    warnings.push(
      ...(await buildPriceWarnings(tx, {
        tenantId: actor.tenantId,
        outletId: input.outletId,
        lines: lines.map((l, i) => ({
          skuId: l.skuId,
          lineNet: costs.lines[i]!.lineNet,
          docDiscountAlloc: costs.lines[i]!.docDiscountAlloc,
          qtyBase: l.qtyBase,
        })),
        canViewCost: actor.permissions.has('inventory.view_cost'),
        labels,
      })),
    )

    return { id, docNo, warnings }
  })
}
