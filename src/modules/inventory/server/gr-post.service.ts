import '@tanstack/react-start/server-only'
import { and, eq, sql } from 'drizzle-orm'
import { addQty, mulRound, parseQty, toMoney } from '~/lib/kernel'
import { assertOutletActive, requireActorPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { AppError } from '~/server/error-classify'
import { withTenant } from '~/server/db'
import { type GrAllocModeInput, type GrDiscountType } from '../domain/gr-costs'
import { auditInventoryEvent } from './audit'
import { nextDocNo } from './doc-no'
import { assertActiveSupplier, assertSupplierPpnAllowed, loadOutletIsPkp, outletBusinessDateNow } from './gr-context.repo'
import { applyMovements, type MovementIntent } from './ledger.service'
import { assertNoMenuSkus } from './menu-sku-guard'
import { goodsReceipt as grTable } from './schema'
import { resolveStockMinus } from './stock-flags.service'
import { assertNoOpenStocktake } from './stocktake-guard'
import { type GrPostResult } from './gr.types'
import { lockGr, loadLines, loadCharges } from './gr-shared'
import { computeOrThrow } from './gr-draft.service'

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
    await assertOutletActive(tx, actor.tenantId, cur.outletId, 'admin.stock.err.outletInactive')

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
