import '@tanstack/react-start/server-only'
import { and, eq, sql } from 'drizzle-orm'
import {
  absQty,
  addMoney,
  addQty,
  cmpQty,
  mulQty,
  parseQty,
  proRate,
  subQty,
  toMoney,
  type Money,
  type Qty,
} from '~/lib/kernel'
import { runtimeIdGenerator as idGen } from '~/lib/runtime-id'
import { requireActorPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { withTenant, type TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { ZERO_QTY } from '../domain/costing'
import { auditInventoryEvent } from './audit'
import { nextDocNo } from './doc-no'
import { outletBusinessDateNow } from './gr-context.repo'
import { applyMovements, balanceKeyOf, lockStockBalances, type MovementIntent } from './ledger.service'
import { assertNoMenuSkus } from './menu-sku-guard'
import { assertOutletInScope, scopeOf } from './outlet-scope'
import { loadInventoryEnabledAt } from './sale-stock.repo'
import { goodsReceipt as grTable, goodsReceiptLine as grLineTable } from './schema'
import { loadSkuLabels, previewInRollback } from './stock-doc-common'
import { resolveStockMinus } from './stock-flags.service'
import { assertNoOpenStocktake } from './stocktake-guard'
import { ensureSystemSupplier } from './supplier.service'

/** Opening balance: stock that already exists when a tenant starts using the system (BR-STK-052). */

export type OpeningBasis = 'PRICE' | 'FREE' | 'AVERAGE' | 'UNKNOWN'

export interface OpeningLineInput {
  readonly skuId: string
  readonly uomId: string
  /** Total on the shelf right now, in `uomId`. */
  readonly physicalQty: string
  readonly unitPrice: number | null
  readonly isFree: boolean
}

export interface OpeningInput {
  readonly id: string
  readonly outletId: string
  readonly lines: readonly OpeningLineInput[]
}

export interface OpeningPreviewLine {
  readonly skuId: string
  readonly uomId: string
  readonly label: string
  readonly baseUomCode: string
  /** All three quantities are in the base unit. */
  readonly recordedQty: Qty
  readonly physicalQty: Qty
  readonly addedQty: Qty
  /** Older units without a cost that will take this line's price too; zero when none (BR-STK-052). */
  readonly oldUnpricedQty: Qty
  /** Value of the added units. */
  readonly value: Money
  readonly basis: OpeningBasis
  /** i18n key when this line cannot be posted. */
  readonly errorKey: string | null
}

/** A device of the outlet that may still hold sales the server has not seen. */
export interface OpeningDevice {
  readonly name: string
  readonly pendingCount: number
}

export interface OpeningPreview {
  readonly lines: readonly OpeningPreviewLine[]
  readonly unsyncedDevices: readonly OpeningDevice[]
  readonly applied: boolean
}

export interface OpeningPostResult {
  readonly id: string
  readonly docNo: string
  readonly applied: boolean
}

interface PlannedLine extends OpeningPreviewLine {
  readonly baseUomId: string
}

function idList(ids: readonly string[]) {
  return sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
}

async function planLines(
  tx: TenantTx,
  tenantId: string,
  outletId: string,
  lines: readonly OpeningLineInput[],
): Promise<PlannedLine[]> {
  const skuIds = [...new Set(lines.map((l) => l.skuId))]
  await assertNoMenuSkus(tx, tenantId, skuIds)
  // Lock first: a concurrent opening balance of the same SKU then waits and sees ours below.
  const balances = await lockStockBalances(
    tx,
    tenantId,
    skuIds.map((skuId) => ({ outletId, skuId })),
  )
  const units = await tx.execute<{
    sku_id: string
    uom_id: string
    factor: string
    base_uom_id: string
    base_uom_code: string
  }>(sql`
    SELECT su.sku_id, su.uom_id, su.conversion_factor::text AS factor, p.base_uom_id, u.code AS base_uom_code
    FROM sku_uom su
    JOIN sku s ON s.tenant_id = su.tenant_id AND s.id = su.sku_id
    JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
    JOIN uom u ON u.tenant_id = p.tenant_id AND u.id = p.base_uom_id
    WHERE su.tenant_id = ${tenantId}::uuid AND su.deleted_at IS NULL AND su.sku_id IN (${idList(skuIds)})`)
  const unitByKey = new Map(units.rows.map((r) => [`${r.sku_id}|${r.uom_id}`, r]))
  const doneRes = await tx.execute<{ sku_id: string }>(sql`
    SELECT DISTINCT l.sku_id
    FROM goods_receipt g
    JOIN goods_receipt_line l ON l.tenant_id = g.tenant_id AND l.goods_receipt_id = g.id
    WHERE g.tenant_id = ${tenantId}::uuid AND g.outlet_id = ${outletId}::uuid
      AND g.kind = 'OPENING' AND g.status = 'POSTED'
      AND l.sku_id IN (${idList(skuIds)})`)
  const done = new Set(doneRes.rows.map((r) => r.sku_id))
  const labels = await loadSkuLabels(tx, tenantId, skuIds)
  const seen = new Set<string>()

  return lines.map((l) => {
    const unit = unitByKey.get(`${l.skuId}|${l.uomId}`)
    if (!unit) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.uomNotOfSku')
    const factor = parseQty(unit.factor)
    const balance = balances.get(balanceKeyOf(outletId, l.skuId))!
    const physicalQty = mulQty(parseQty(l.physicalQty), factor)
    const addedQty = subQty(physicalQty, balance.qty)
    const adds = cmpQty(addedQty, ZERO_QTY) > 0

    let errorKey: string | null = null
    if (seen.has(l.skuId)) errorKey = 'admin.stock.err.openingDuplicateSku'
    else if (done.has(l.skuId)) errorKey = 'admin.stock.err.openingAlreadyDone'
    else if (!adds) errorKey = 'admin.stock.err.openingNotMore'
    seen.add(l.skuId)

    const price = l.unitPrice ?? 0
    let basis: OpeningBasis
    let value: Money = toMoney(0)
    if (l.isFree) {
      basis = 'FREE'
    } else if (price > 0) {
      basis = 'PRICE'
      if (adds) value = proRate(toMoney(price), addedQty, factor)
    } else if (!balance.costUnknown) {
      // No price typed, but the item already has one: value the new units at it.
      basis = 'AVERAGE'
      if (adds && cmpQty(balance.refQty, ZERO_QTY) > 0) value = proRate(balance.refValue, addedQty, balance.refQty)
    } else {
      basis = 'UNKNOWN'
    }

    // A first price reaches everything already there or already used, not only the added units.
    const takesPrice = balance.costUnknown && (basis === 'PRICE' || basis === 'FREE')
    const oldUnpricedQty = takesPrice ? addQty(absQty(balance.qty), balance.uncostedOutQty) : ZERO_QTY

    return {
      skuId: l.skuId,
      uomId: l.uomId,
      label: labels.get(l.skuId) ?? l.skuId,
      baseUomId: unit.base_uom_id,
      baseUomCode: unit.base_uom_code,
      recordedQty: balance.qty,
      physicalQty,
      addedQty,
      oldUnpricedQty,
      value,
      basis,
      errorKey,
    }
  })
}

async function listUnsyncedDevices(tx: TenantTx, tenantId: string, outletId: string): Promise<OpeningDevice[]> {
  const res = await tx.execute<{ name: string; pending_count: number }>(sql`
    SELECT d.name, COALESCE(s.pending_count, 0) AS pending_count
    FROM device d
    JOIN cash_master c ON c.tenant_id = d.tenant_id AND c.id = d.register_id
    LEFT JOIN device_sync_status s ON s.tenant_id = d.tenant_id AND s.device_id = d.id
    WHERE d.tenant_id = ${tenantId}::uuid AND c.outlet_id = ${outletId}::uuid AND d.revoked_at IS NULL
      AND (COALESCE(s.pending_count, 0) > 0
        OR s.last_success_sync_at IS NULL
        OR s.last_success_sync_at < now() - interval '15 minutes')
    ORDER BY d.name`)
  return res.rows.map((r) => ({ name: r.name, pendingCount: Number(r.pending_count) }))
}

function authorize(actor: IdentityAuthActor, outletId: string): void {
  requireActorPermission(actor, 'inventory.cost_adjust', { outletId })
  assertOutletInScope(scopeOf(actor), outletId)
}

async function assertTrackingEnabled(tx: TenantTx, tenantId: string, outletId: string): Promise<void> {
  if (!(await loadInventoryEnabledAt(tx, tenantId, outletId))) {
    throw new AppError('VALIDATION_FAILED', 'admin.stock.trackingNotEnabled')
  }
}

/** What posting would do. Writes nothing. */
export async function previewOpeningBalance(actor: IdentityAuthActor, input: OpeningInput): Promise<OpeningPreview> {
  authorize(actor, input.outletId)
  return previewInRollback<OpeningPreview>(actor.tenantId, async (tx) => {
    await assertTrackingEnabled(tx, actor.tenantId, input.outletId)
    const plan = await planLines(tx, actor.tenantId, input.outletId, input.lines)
    return {
      lines: plan.map(({ baseUomId: _baseUomId, ...line }) => line),
      unsyncedDevices: await listUnsyncedDevices(tx, actor.tenantId, input.outletId),
      applied: false,
    }
  })
}

export async function postOpeningBalance(actor: IdentityAuthActor, input: OpeningInput): Promise<OpeningPostResult> {
  authorize(actor, input.outletId)
  const { tenantId } = actor
  return withTenant(tenantId, async (tx) => {
    await assertTrackingEnabled(tx, tenantId, input.outletId)
    const skuIds = input.lines.map((l) => l.skuId)
    await assertNoOpenStocktake(tx, tenantId, input.outletId, skuIds)
    // Number first, balances second: posting a goods receipt locks in this order, the reverse deadlocks.
    const nowIso = new Date().toISOString()
    const businessDate = await outletBusinessDateNow(tx, tenantId, input.outletId, nowIso)
    const docNo = await nextDocNo(tx, { tenantId, outletId: input.outletId, kind: 'GR', businessDate })
    const plan = await planLines(tx, tenantId, input.outletId, input.lines)

    // A retry of the same request. Checked after the locks so a double click cannot post twice.
    const existing = await tx
      .select({ docNo: grTable.docNo })
      .from(grTable)
      .where(and(eq(grTable.tenantId, tenantId), eq(grTable.id, input.id), eq(grTable.kind, 'OPENING')))
    if (existing[0]) return { id: input.id, docNo: existing[0].docNo, applied: false }

    const bad = plan.find((p) => p.errorKey !== null)
    if (bad) throw new AppError('VALIDATION_FAILED', bad.errorKey!, { params: { item: bad.label } })

    const supplierId = await ensureSystemSupplier(tx, tenantId)
    const total = plan.reduce<Money>((sum, p) => addMoney(sum, p.value), toMoney(0))

    // Inserted as a draft and then marked posted, like any goods receipt.
    await tx.insert(grTable).values({
      id: input.id,
      tenantId,
      outletId: input.outletId,
      docNo,
      status: 'DRAFT',
      businessDate,
      createdBy: actor.appUserId,
      createdAt: nowIso,
      updatedAt: nowIso,
      supplierId,
      kind: 'OPENING',
      noInvoiceReason: 'Saldo awal',
      isPkp: false,
      supplierIsPkp: false,
      grossTotal: total,
      invoiceTotal: total,
      totalValue: total,
    })
    const lines = plan.map((p, i) => ({
      id: idGen.newId(),
      tenantId,
      goodsReceiptId: input.id,
      lineNo: i + 1,
      skuId: p.skuId,
      // Stored in the base unit: the typed unit only matters for the shelf count.
      uomId: p.baseUomId,
      qty: p.addedQty,
      conversionFactor: parseQty('1'),
      qtyBase: p.addedQty,
      unitCost: p.basis === 'UNKNOWN' ? null : proRate(p.value, parseQty('1'), p.addedQty),
      lineValue: p.value,
      lineNet: p.value,
      costValue: p.value,
      taxable: false,
    }))
    await tx.insert(grLineTable).values(lines)
    await tx
      .update(grTable)
      .set({ status: 'POSTED', postedAt: nowIso, postedBy: actor.appUserId })
      .where(and(eq(grTable.tenantId, tenantId), eq(grTable.id, input.id)))

    const intents: MovementIntent[] = plan.map((p, i) => ({
      outletId: input.outletId,
      skuId: p.skuId,
      kind: 'IN',
      qty: p.addedQty,
      valueIn: p.value,
      costBasisHint: 'DECLARED',
      movementType: 'GR_IN',
      sourceType: 'GR_LINE',
      sourceId: lines[i]!.id,
      occurredAt: nowIso,
      businessDate,
      order: i + 1,
      declaredFree: p.basis === 'FREE',
      marksEstimate: p.basis === 'AVERAGE',
    }))
    await applyMovements(tx, { tenantId, actorId: actor.appUserId, processedAt: nowIso }, intents)
    await resolveStockMinus(tx, { tenantId, outletId: input.outletId, skuIds })
    await auditInventoryEvent(tx, {
      action: 'opening_balance.posted',
      entityType: 'goods_receipt',
      entityId: input.id,
      entityLabel: docNo,
      outletId: input.outletId,
      actorUserId: actor.appUserId,
      afterData: { doc_no: docNo, total_value: total, line_count: lines.length },
    })
    return { id: input.id, docNo, applied: true }
  })
}
