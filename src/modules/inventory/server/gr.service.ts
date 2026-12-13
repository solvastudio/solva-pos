import '@tanstack/react-start/server-only'
import { and, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm'
import { STOCK_DOC_PAGE_SIZE, type StockDocListQuery } from '~/lib/contracts/inventory'
import { lineSkuMatch, searchPattern, type PagedRows } from './stock-doc-list'
import { resolveDocDateWindow } from './stock-doc-window'
import { addQty, cmpQty, isUuid, mulQty, mulRound, parseQty, toMoney, type Money, type Qty } from '~/lib/kernel'
import { runtimeIdGenerator as idGen } from '~/lib/runtime-id'
import { selectTaxRate } from '~/lib/sales-calc'
import { getOutletTimezone, getTaxRateHistory, requireActorAnyPermission, requireActorPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { AppError } from '~/server/error-classify'
import { withTenant, type TenantTx } from '~/server/db'
import { nowIsoFrom } from '~/server/service-deps'
import {
  computeGrCosts,
  GrCostError,
  type GrAllocModeInput,
  type GrCostInput,
  type GrCostResult,
  type GrDiscountType,
} from '../domain/gr-costs'
import { auditInventoryEvent } from './audit'
import { draftDocNo, nextDocNo } from './doc-no'
import {
  assertActiveSupplier,
  assertSupplierPpnAllowed,
  loadOutletIsPkp,
  loadSkuTaxable,
  outletBusinessDateNow,
  outletCalendarDateNow,
} from './gr-context.repo'
import { applyMovements, type MovementIntent } from './ledger.service'
import { assertNoMenuSkus } from './menu-sku-guard'
import { assertOutletInScope, scopeOf } from './outlet-scope'
import { loadInventoryEnabledAt } from './sale-stock.repo'
import { buildPriceWarnings } from './price-warning.service'
import { goodsReceipt as grTable, goodsReceiptCharge as grChargeTable, goodsReceiptLine as grLineTable } from './schema'
import { loadSkuLabels } from './stock-doc-common'
import { resolveStockMinus } from './stock-flags.service'
import { assertNoOpenStocktake } from './stocktake-guard'

export interface GrLineInput {
  readonly skuId: string
  readonly uomId: string
  readonly qty: string
  readonly qtyBonus?: string | null
  readonly unitCost?: number | null
  readonly lineValue?: number | null
  readonly discountType?: 'PERCENT' | 'NOMINAL' | null
  readonly discountPct?: string | null
  readonly discountInput?: number | null
  readonly taxable?: boolean | null
  readonly manualDocDiscountAlloc?: number | null
  readonly manualChargeAlloc?: number | null
}

export interface GrChargeInput {
  readonly label: string
  readonly amount: number
}

export interface GrDraftInput {
  readonly id?: string
  readonly outletId: string
  readonly supplierId: string
  readonly supplierRef?: string | null
  readonly noInvoiceReason?: string | null
  readonly supplierInvoiceDate?: string | null
  readonly note?: string | null
  readonly docDiscountType?: 'PERCENT' | 'NOMINAL' | null
  readonly docDiscountPct?: string | null
  readonly docDiscountInput?: number | null
  readonly charges?: readonly GrChargeInput[]
  readonly ppnAmount?: number
  readonly pricesIncludePpn?: boolean
  readonly allocMode?: 'AUTO' | 'MANUAL'
  readonly lines: readonly GrLineInput[]
}

/** Non-blocking notice returned by `saveGrDraft` (DESIGN §6.5 `admin.stock.warn.*`). */
export interface GrWarning {
  readonly key: string
  readonly params: Readonly<Record<string, string>>
}

export interface GrSaveResult {
  readonly id: string
  readonly docNo: string
  readonly warnings: readonly GrWarning[]
}

export interface GrPostResult {
  readonly id: string
  readonly docNo: string
  /** `null` when the actor lacks `inventory.view_cost` (BR-AUT-016 item 10). */
  readonly totalValue: number | null
  readonly invoiceTotal: number
  readonly applied: boolean
}

export interface GrDetailLine {
  readonly id: string
  readonly lineNo: number
  readonly skuId: string
  /** Current catalog labels, read regardless of SKU status so old documents stay readable. */
  readonly skuCode: string
  readonly productName: string
  readonly uomId: string
  readonly uomCode: string
  readonly qty: string
  readonly qtyBonus: string
  readonly conversionFactor: string
  readonly qtyBase: string
  readonly qtyBonusBase: string
  readonly unitCost: number | null
  /** Typed gross value (NULL when a unit cost was typed); includes PPN when `pricesIncludePpn`. */
  readonly lineValueInput: number | null
  readonly lineValue: number
  readonly discountType: 'PERCENT' | 'NOMINAL' | null
  readonly discountPct: string | null
  readonly discountInput: number | null
  readonly lineDiscount: number
  readonly lineNet: number
  readonly taxable: boolean
  /** Typed (manual) or computed allocations; visible when MANUAL mode so the form can edit them. */
  readonly docDiscountAllocInput: number | null
  readonly docDiscountAlloc: number | null
  readonly chargeAlloc: number | null
  readonly ppnAlloc: number | null
  readonly costValue: number | null
}

export interface GrDetail {
  readonly id: string
  readonly docNo: string
  readonly kind: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly cancelReason: string | null
  readonly outletId: string
  readonly businessDate: string
  readonly supplierId: string
  readonly supplierRef: string | null
  readonly noInvoiceReason: string | null
  readonly supplierInvoiceDate: string | null
  readonly note: string | null
  readonly isPkp: boolean | null
  readonly supplierIsPkp: boolean | null
  readonly pricesIncludePpn: boolean
  readonly docDiscountType: 'PERCENT' | 'NOMINAL' | null
  readonly docDiscountPct: string | null
  readonly docDiscountInput: number | null
  readonly docDiscountAmount: number
  readonly grossTotal: number
  readonly lineDiscountTotal: number
  readonly chargesTotal: number
  readonly ppnAmount: number
  readonly invoiceTotal: number
  readonly allocMode: 'AUTO' | 'MANUAL'
  readonly totalValue: number | null
  readonly charges: ReadonlyArray<{ readonly lineNo: number; readonly label: string; readonly amount: number }>
  readonly lines: readonly GrDetailLine[]
}

export interface GrListRow {
  readonly id: string
  readonly docNo: string
  readonly kind: string
  readonly status: string
  readonly outletId: string
  readonly businessDate: string
  readonly supplierId: string
  readonly supplierRef: string | null
  readonly noInvoiceReason: string | null
  readonly invoiceTotal: number
  readonly totalValue: number | null
}

export interface GrHeaderCorrectionInput {
  readonly id: string
  readonly supplierId: string
  readonly supplierRef?: string | null
  readonly noInvoiceReason?: string | null
  readonly supplierInvoiceDate?: string | null
  readonly note?: string | null
}

const ZERO_QTY = parseQty('0')

/** Empty strings become null; a "no invoice" reason clears the invoice number. */
function normalizeInvoice(input: { supplierRef?: string | null; noInvoiceReason?: string | null }) {
  const reason = input.noInvoiceReason?.trim() ? input.noInvoiceReason.trim() : null
  const ref = reason ? null : input.supplierRef?.trim() ? input.supplierRef.trim() : null
  return { supplierRef: ref, noInvoiceReason: reason }
}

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
function computeOrThrow(input: GrCostInput): GrCostResult {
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
        .set({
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
          updatedAt: nowIso,
        })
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
        businessDate: bd,
        createdBy: actor.appUserId,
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

async function lockGr(tx: TenantTx, tenantId: string, id: string): Promise<LockedGrHead> {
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

/**
 * Posts a GR (BR-STK-020/022/034..037, FLOW-11): locks the document, snapshots PKP and posting date,
 * recomputes the full value chain server-side, writes GR_IN ledger rows, and audits the event.
 */
export async function postGr(actor: IdentityAuthActor, id: string): Promise<GrPostResult> {
  const canViewCost = actor.permissions.has('inventory.view_cost')
  return withTenant(actor.tenantId, async (tx) => {
    const cur = await lockGr(tx, actor.tenantId, id)
    requireActorPermission(actor, 'inventory.manage', { outletId: cur.outletId })
    if (cur.status === 'POSTED') {
      const row = (
        await tx
          .select({ totalValue: grTable.totalValue, invoiceTotal: grTable.invoiceTotal })
          .from(grTable)
          .where(and(eq(grTable.tenantId, actor.tenantId), eq(grTable.id, id)))
      )[0]!
      return {
        id,
        docNo: cur.docNo,
        totalValue: canViewCost ? row.totalValue : null,
        invoiceTotal: row.invoiceTotal,
        applied: false,
      }
    }

    const enabledAt = await loadInventoryEnabledAt(tx, actor.tenantId, cur.outletId)
    if (!enabledAt) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.trackingNotEnabled')
    }

    const headRows = await tx
      .select()
      .from(grTable)
      .where(and(eq(grTable.tenantId, actor.tenantId), eq(grTable.id, id)))
    const head = headRows[0]!
    const lines = await loadLines(tx, actor.tenantId, id)
    if (lines.length === 0) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.emptyDocNotPostable')
    }
    const charges = await loadCharges(tx, actor.tenantId, id)

    await assertNoMenuSkus(
      tx,
      actor.tenantId,
      lines.map((l) => l.skuId),
    )
    await assertNoOpenStocktake(
      tx,
      actor.tenantId,
      cur.outletId,
      lines.map((l) => l.skuId),
    )
    const supplier = await assertActiveSupplier(tx, actor.tenantId, cur.supplierId)

    if ((cur.supplierRef === null) === (cur.noInvoiceReason === null)) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.invoiceRefRequired')
    }

    assertSupplierPpnAllowed(supplier.isPkp, head.ppnAmount, head.pricesIncludePpn)

    const isPkp = await loadOutletIsPkp(tx, actor.tenantId, cur.outletId)
    const allocMode = head.allocMode as GrAllocModeInput
    const costs = computeOrThrow({
      isPkp,
      allocMode,
      docDiscountType: (head.docDiscountType as GrDiscountType | null) ?? null,
      docDiscountPct: head.docDiscountPct,
      docDiscountInput: head.docDiscountInput === null ? null : toMoney(head.docDiscountInput),
      chargeAmounts: charges.map((c) => toMoney(c.amount)),
      ppnAmount: toMoney(head.ppnAmount),
      pricesIncludePpn: head.pricesIncludePpn,
      lines: lines.map((l) => ({
        lineNo: l.lineNo,
        lineValue:
          l.lineValueInput !== null
            ? toMoney(l.lineValueInput)
            : l.unitCost !== null
              ? mulRound(toMoney(l.unitCost), parseQty(l.qty))
              : toMoney(l.lineValue),
        discountType: l.discountType,
        discountPct: l.discountPct,
        discountInput: l.discountInput === null ? null : toMoney(l.discountInput),
        taxable: l.taxable,
        manualDocDiscountAlloc: allocMode === 'MANUAL' ? toMoney(l.docDiscountAllocInput ?? l.docDiscountAlloc) : null,
        manualChargeAlloc: allocMode === 'MANUAL' ? toMoney(l.chargeAlloc) : null,
      })),
    })

    const nowIso = new Date().toISOString()
    const bd = await outletBusinessDateNow(tx, actor.tenantId, cur.outletId, nowIso)

    // Update lines before marking the parent POSTED so the immutability trigger allows recomputed columns.
    // One statement for every line (the contract caps a goods receipt at 200 lines).
    const costRows = lines.map((l, i) => {
      const c = costs.lines[i]!
      return sql`(${l.id}::uuid, ${c.lineValue}::bigint, ${c.lineDiscount}::bigint, ${c.lineNet}::bigint, ${c.docDiscountAlloc}::bigint, ${c.chargeAlloc}::bigint, ${c.ppnAlloc}::bigint, ${c.costValue}::bigint)`
    })
    await tx.execute(sql`
      UPDATE goods_receipt_line AS l SET
        line_value = v.line_value,
        line_discount = v.line_discount,
        line_net = v.line_net,
        doc_discount_alloc = v.doc_discount_alloc,
        charge_alloc = v.charge_alloc,
        ppn_alloc = v.ppn_alloc,
        cost_value = v.cost_value
      FROM (VALUES ${sql.join(costRows, sql`, `)})
        AS v(id, line_value, line_discount, line_net, doc_discount_alloc, charge_alloc, ppn_alloc, cost_value)
      WHERE l.tenant_id = ${actor.tenantId}::uuid AND l.id = v.id
    `)

    const docNo = await nextDocNo(tx, {
      tenantId: actor.tenantId,
      outletId: cur.outletId,
      kind: 'GR',
      businessDate: bd,
    })

    const intents: MovementIntent[] = lines.map((l, i) => {
      const c = costs.lines[i]!
      return {
        outletId: cur.outletId,
        skuId: l.skuId,
        kind: 'IN',
        qty: addQty(parseQty(l.qtyBase), parseQty(l.qtyBonusBase)),
        valueIn: c.costValue,
        costBasisHint: 'DECLARED',
        movementType: 'GR_IN',
        sourceType: 'GR_LINE',
        sourceId: l.id,
        occurredAt: nowIso,
        businessDate: bd,
        order: l.lineNo,
      }
    })
    await applyMovements(tx, { tenantId: actor.tenantId, actorId: actor.appUserId, processedAt: nowIso }, intents)

    await tx
      .update(grTable)
      .set({
        status: 'POSTED',
        postedAt: nowIso,
        postedBy: actor.appUserId,
        docNo,
        businessDate: bd,
        isPkp,
        supplierIsPkp: supplier.isPkp,
        grossTotal: costs.grossTotal,
        lineDiscountTotal: costs.lineDiscountTotal,
        docDiscountAmount: costs.docDiscountAmount,
        chargesTotal: costs.chargesTotal,
        ppnAmount: costs.ppnAmount,
        invoiceTotal: costs.invoiceTotal,
        totalValue: costs.totalValue,
        updatedAt: nowIso,
      })
      .where(and(eq(grTable.tenantId, actor.tenantId), eq(grTable.id, id)))

    await resolveStockMinus(tx, {
      tenantId: actor.tenantId,
      outletId: cur.outletId,
      skuIds: lines.map((l) => l.skuId),
    })
    await auditInventoryEvent(tx, {
      action: 'gr.posted',
      entityType: 'goods_receipt',
      entityId: id,
      entityLabel: docNo,
      outletId: cur.outletId,
      actorUserId: actor.appUserId,
      afterData: {
        doc_no: docNo,
        supplier_id: cur.supplierId,
        supplier_ref: cur.supplierRef,
        no_invoice_reason: cur.noInvoiceReason,
        is_pkp: isPkp,
        supplier_is_pkp: supplier.isPkp,
        prices_include_ppn: head.pricesIncludePpn,
        invoice_total: costs.invoiceTotal,
        total_value: costs.totalValue,
        line_count: lines.length,
      },
    })
    return {
      id,
      docNo,
      totalValue: canViewCost ? costs.totalValue : null,
      invoiceTotal: costs.invoiceTotal,
      applied: true,
    }
  })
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

async function loadLines(tx: TenantTx, tenantId: string, grId: string): Promise<StoredGrLineRow[]> {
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

async function loadCharges(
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

async function loadLineLabels(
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

/** Reads a single GR document with lines and charges; masks cost totals when `inventory.view_cost` is absent. */
export async function getGr(actor: IdentityAuthActor, id: string): Promise<GrDetail> {
  requireActorAnyPermission(actor, ['inventory.manage', 'inventory.cost_adjust'])
  const scope = scopeOf(actor)
  const canViewCost = actor.permissions.has('inventory.view_cost')
  return withTenant(actor.tenantId, async (tx) => {
    const rows = await tx
      .select()
      .from(grTable)
      .where(and(eq(grTable.tenantId, actor.tenantId), eq(grTable.id, id)))
    const head = rows[0]
    if (!head) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.docNotFound')
    assertOutletInScope(scope, head.outletId)

    const [charges, lines, labels] = await Promise.all([
      loadCharges(tx, actor.tenantId, id),
      loadLines(tx, actor.tenantId, id),
      loadLineLabels(tx, actor.tenantId, id),
    ])
    const allocMode = head.allocMode as 'AUTO' | 'MANUAL'
    const keepManualAllocs = canViewCost || allocMode === 'MANUAL'

    return {
      id: head.id,
      docNo: head.docNo,
      kind: head.kind,
      status: head.status as GrDetail['status'],
      cancelReason: head.cancelReason,
      outletId: head.outletId,
      businessDate: head.businessDate,
      supplierId: head.supplierId,
      supplierRef: head.supplierRef,
      noInvoiceReason: head.noInvoiceReason,
      supplierInvoiceDate: head.supplierInvoiceDate,
      note: head.note,
      isPkp: head.isPkp,
      supplierIsPkp: head.supplierIsPkp,
      pricesIncludePpn: head.pricesIncludePpn,
      docDiscountType: (head.docDiscountType as 'PERCENT' | 'NOMINAL' | null) ?? null,
      docDiscountPct: head.docDiscountPct,
      docDiscountInput: head.docDiscountInput,
      docDiscountAmount: head.docDiscountAmount,
      grossTotal: head.grossTotal,
      lineDiscountTotal: head.lineDiscountTotal,
      chargesTotal: head.chargesTotal,
      ppnAmount: head.ppnAmount,
      invoiceTotal: head.invoiceTotal,
      allocMode,
      totalValue: canViewCost ? head.totalValue : null,
      charges,
      lines: lines.map((l) => ({
        id: l.id,
        lineNo: l.lineNo,
        skuId: l.skuId,
        skuCode: labels.get(l.id)?.skuCode ?? '',
        productName: labels.get(l.id)?.productName ?? '',
        uomId: l.uomId,
        uomCode: labels.get(l.id)?.uomCode ?? '',
        qty: l.qty,
        qtyBonus: l.qtyBonus,
        conversionFactor: l.conversionFactor,
        qtyBase: l.qtyBase,
        qtyBonusBase: l.qtyBonusBase,
        unitCost: l.unitCost,
        lineValueInput: l.lineValueInput,
        lineValue: l.lineValue,
        discountType: l.discountType,
        discountPct: l.discountPct,
        discountInput: l.discountInput,
        lineDiscount: l.lineDiscount,
        lineNet: l.lineNet,
        taxable: l.taxable,
        docDiscountAllocInput: keepManualAllocs ? l.docDiscountAllocInput : null,
        docDiscountAlloc: keepManualAllocs ? l.docDiscountAlloc : null,
        chargeAlloc: keepManualAllocs ? l.chargeAlloc : null,
        ppnAlloc: canViewCost ? l.ppnAlloc : null,
        costValue: canViewCost ? l.costValue : null,
      })),
    }
  })
}

export async function listGr(actor: IdentityAuthActor, filter?: { outletId?: string }): Promise<GrListRow[]> {
  requireActorAnyPermission(actor, ['inventory.manage', 'inventory.cost_adjust'])
  const scope = scopeOf(actor)
  if (filter?.outletId) {
    assertOutletInScope(scope, filter.outletId)
  }
  if (scope !== null && scope.length === 0) {
    return []
  }
  const canViewCost = actor.permissions.has('inventory.view_cost')
  return withTenant(actor.tenantId, async (tx) => {
    const rows = await tx
      .select({
        id: grTable.id,
        docNo: grTable.docNo,
        kind: grTable.kind,
        status: grTable.status,
        outletId: grTable.outletId,
        businessDate: grTable.businessDate,
        supplierId: grTable.supplierId,
        supplierRef: grTable.supplierRef,
        noInvoiceReason: grTable.noInvoiceReason,
        invoiceTotal: grTable.invoiceTotal,
        totalValue: grTable.totalValue,
      })
      .from(grTable)
      .where(
        and(
          eq(grTable.tenantId, actor.tenantId),
          filter?.outletId ? eq(grTable.outletId, filter.outletId) : sql`true`,
          scope === null ? sql`true` : inArray(grTable.outletId, [...scope]),
        ),
      )
      .orderBy(desc(grTable.businessDate), desc(grTable.docNo))
    return rows.map((r) => ({
      ...r,
      totalValue: canViewCost ? r.totalValue : null,
    }))
  })
}

export async function listGrPage(
  actor: IdentityAuthActor,
  query: StockDocListQuery,
  deps?: { nowIso?: () => string },
): Promise<PagedRows<GrListRow>> {
  requireActorAnyPermission(actor, ['inventory.manage', 'inventory.cost_adjust'])
  const scope = scopeOf(actor)
  if (query.outletId) assertOutletInScope(scope, query.outletId)
  if (scope !== null && scope.length === 0) return { rows: [], total: 0 }
  const canViewCost = actor.permissions.has('inventory.view_cost')
  const pattern = searchPattern(query.q)
  const page = query.page ?? 1
  return withTenant(actor.tenantId, async (tx) => {
    const listWindow = await resolveDocDateWindow(tx, actor.tenantId, scope, query, nowIsoFrom(deps))
    const rows = await tx
      .select({
        id: grTable.id,
        docNo: grTable.docNo,
        kind: grTable.kind,
        status: grTable.status,
        outletId: grTable.outletId,
        businessDate: grTable.businessDate,
        supplierId: grTable.supplierId,
        supplierRef: grTable.supplierRef,
        noInvoiceReason: grTable.noInvoiceReason,
        invoiceTotal: grTable.invoiceTotal,
        totalValue: grTable.totalValue,
        total: sql<number>`count(*) OVER ()`.mapWith(Number),
      })
      .from(grTable)
      .where(
        and(
          eq(grTable.tenantId, actor.tenantId),
          scope === null ? sql`true` : inArray(grTable.outletId, [...scope]),
          query.outletId ? eq(grTable.outletId, query.outletId) : sql`true`,
          query.status ? eq(grTable.status, query.status) : sql`true`,
          query.supplierId ? eq(grTable.supplierId, query.supplierId) : sql`true`,
          gte(grTable.businessDate, listWindow.dateFrom),
          lte(grTable.businessDate, listWindow.dateTo),
          pattern
            ? or(
                sql`${grTable.docNo} ILIKE ${pattern} ESCAPE '\\'`,
                sql`${grTable.supplierRef} ILIKE ${pattern} ESCAPE '\\'`,
                lineSkuMatch('goods_receipt_line', 'goods_receipt_id', sql`${grTable.id}`, sql`${grTable.tenantId}`, pattern),
              )
            : sql`true`,
        ),
      )
      .orderBy(desc(grTable.businessDate), desc(grTable.docNo), desc(grTable.id))
      .limit(STOCK_DOC_PAGE_SIZE)
      .offset((page - 1) * STOCK_DOC_PAGE_SIZE)
    return {
      rows: rows.map(({ total: _total, ...r }) => ({ ...r, totalValue: canViewCost ? r.totalValue : null })),
      total: rows[0]?.total ?? 0,
      window: listWindow,
    }
  })
}

/** Corrects non-financial header metadata on a POSTED GR (BR-STK-022); audited as `gr.header_corrected`. */
export async function updateGrHeader(
  actor: IdentityAuthActor,
  input: GrHeaderCorrectionInput,
): Promise<{ id: string }> {
  return withTenant(actor.tenantId, async (tx) => {
    const cur = await lockGr(tx, actor.tenantId, input.id)
    if (cur.status !== 'POSTED') {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.grNotPosted')
    }
    requireActorPermission(actor, 'inventory.cost_adjust', { outletId: cur.outletId })
    await assertActiveSupplier(tx, actor.tenantId, input.supplierId)
    const inv = normalizeInvoice(input)
    if ((inv.supplierRef === null) === (inv.noInvoiceReason === null)) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.invoiceRefRequired')
    }

    const before = {
      supplierId: cur.supplierId,
      supplierRef: cur.supplierRef,
      noInvoiceReason: cur.noInvoiceReason,
      supplierInvoiceDate: cur.supplierInvoiceDate,
      note: cur.note,
    }
    const after = {
      supplierId: input.supplierId,
      supplierRef: inv.supplierRef,
      noInvoiceReason: inv.noInvoiceReason,
      supplierInvoiceDate: input.supplierInvoiceDate ?? null,
      note: input.note?.trim() ? input.note.trim() : null,
    }
    if (
      before.supplierId === after.supplierId &&
      before.supplierRef === after.supplierRef &&
      before.noInvoiceReason === after.noInvoiceReason &&
      before.supplierInvoiceDate === after.supplierInvoiceDate &&
      before.note === after.note
    ) {
      return { id: input.id }
    }

    await tx
      .update(grTable)
      .set({
        supplierId: after.supplierId,
        supplierRef: after.supplierRef,
        noInvoiceReason: after.noInvoiceReason,
        supplierInvoiceDate: after.supplierInvoiceDate,
        note: after.note,
        updatedAt: new Date().toISOString(),
      })
      .where(and(eq(grTable.tenantId, actor.tenantId), eq(grTable.id, input.id)))

    await auditInventoryEvent(tx, {
      action: 'gr.header_corrected',
      entityType: 'goods_receipt',
      entityId: input.id,
      entityLabel: cur.docNo,
      outletId: cur.outletId,
      actorUserId: actor.appUserId,
      beforeData: before,
      afterData: after,
    })
    return { id: input.id }
  })
}

/** Form context for an outlet: PKP status, outlet calendar date, and the PPN rate for the suggestion (BR-STK-036/049/051). */
export async function getGrOutletContext(
  actor: IdentityAuthActor,
  outletId: string,
): Promise<{ isPkp: boolean; today: string; ppnRate: string | null }> {
  requireActorAnyPermission(actor, ['inventory.manage', 'inventory.cost_adjust'])
  assertOutletInScope(scopeOf(actor), outletId)
  return withTenant(actor.tenantId, async (tx) => {
    const today = await outletCalendarDateNow(tx, actor.tenantId, outletId, new Date().toISOString())
    const history = await getTaxRateHistory(tx, outletId)
    return {
      isPkp: await loadOutletIsPkp(tx, actor.tenantId, outletId),
      today,
      ppnRate: selectTaxRate(history, 'PPN', outletId, today)?.rate ?? null,
    }
  })
}
