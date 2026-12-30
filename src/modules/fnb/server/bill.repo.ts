import '@tanstack/react-start/server-only'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type {
  BillHandoverStatus,
  BillItemStatus,
  BillSplitMode,
  BillStatus,
  DiscountType,
  PriceSource,
  ProductType,
} from '~/lib/contracts'
import { runtimeIdGenerator as billRepoIdGen } from '~/lib/runtime-id'
import { getSkuProductTypes } from '~/modules/catalog/public'
import type { TenantTx } from '~/server/db'
import type {
  BillEventEnvelopeV1,
  BillEventEnvelopeV2,
  BillProjectionItem,
  BillProjectionItemModifier,
  BillProjectionState,
} from '../shared'
import { bill, billEvent, billItem, billItemModifier, fnbTable } from './schema'

export interface BillRow {
  readonly id: string
  readonly tenantId: string
  readonly outletId: string
  readonly outletTimezone: string
  readonly tableId: string
  readonly billRef: string
  readonly status: BillStatus
  readonly leaseDeviceId: string
  readonly leaseRegisterId: string
  readonly handoverStatus: BillHandoverStatus
  readonly handoverTargetRegisterId: string | null
  readonly handoverEventId: string | null
  readonly handoverRequestedAt: string | null
  readonly prebillSeq: number | null
  readonly prebillPrintedAt: string | null
  readonly lastContentSeq: number
  readonly parentBillId: string | null
  readonly splitMode: BillSplitMode | null
  readonly shareIndex: number | null
  readonly shareCount: number | null
  readonly mergedIntoBillId: string | null
  readonly billDiscountType: DiscountType | null
  readonly billDiscountPct: string | null
  readonly billDiscountInput: number | null
  readonly billDiscountApprovedBy: string | null
  readonly customerName: string | null
  readonly customerPhone: string | null
  readonly lastEventSeq: number
  readonly lastEventAt: string | null
  readonly closedAt: string | null
}

function mapBillRow(r: typeof bill.$inferSelect): BillRow {
  return {
    id: r.id,
    tenantId: r.tenantId,
    outletId: r.outletId,
    outletTimezone: r.outletTimezone,
    tableId: r.tableId,
    billRef: r.billRef,
    status: r.status as BillStatus,
    leaseDeviceId: r.leaseDeviceId,
    leaseRegisterId: r.leaseRegisterId,
    handoverStatus: r.handoverStatus as BillHandoverStatus,
    handoverTargetRegisterId: r.handoverTargetRegisterId,
    handoverEventId: r.handoverEventId,
    handoverRequestedAt: r.handoverRequestedAt,
    prebillSeq: r.prebillSeq,
    prebillPrintedAt: r.prebillPrintedAt,
    lastContentSeq: r.lastContentSeq,
    parentBillId: r.parentBillId,
    splitMode: (r.splitMode as BillSplitMode | null) ?? null,
    shareIndex: r.shareIndex,
    shareCount: r.shareCount,
    mergedIntoBillId: r.mergedIntoBillId,
    billDiscountType: (r.billDiscountType as DiscountType | null) ?? null,
    billDiscountPct: r.billDiscountPct,
    billDiscountInput: r.billDiscountInput,
    billDiscountApprovedBy: r.billDiscountApprovedBy,
    customerName: r.customerName,
    customerPhone: r.customerPhone,
    lastEventSeq: r.lastEventSeq,
    lastEventAt: r.lastEventAt,
    closedAt: r.closedAt,
  }
}

export function newBillRepoId(): string {
  return billRepoIdGen.newId()
}

export type BillItemInsertRow = typeof billItem.$inferInsert
export type BillItemModifierInsertRow = typeof billItemModifier.$inferInsert

/** Every persisted bill item carries a resolved snapshot (BR-CAT-044); unresolved items are a bug. */
function requireSnapshot(item: BillProjectionItem): { productType: ProductType; trackStock: boolean } {
  if (item.productType === null || item.trackStock === null) {
    throw new Error(`Bill item ${item.id} has no product type snapshot`)
  }
  return { productType: item.productType, trackStock: item.trackStock }
}

/**
 * Fills null snapshots (items from v1 ITEM_ADDED events) with the product as it is now (BR-CAT-044).
 * Items that already carry a snapshot are returned unchanged.
 */
export async function resolveItemTypeSnapshots(
  tx: TenantTx,
  tenantId: string,
  items: ReadonlyMap<string, BillProjectionItem>,
): Promise<Map<string, BillProjectionItem>> {
  const missing = [...items.values()].filter((it) => it.productType === null || it.trackStock === null)
  if (missing.length === 0) return new Map(items)
  const current = await getSkuProductTypes(
    tx,
    tenantId,
    missing.map((it) => it.skuId),
  )
  const out = new Map(items)
  for (const it of missing) {
    const snap = current.get(it.skuId)
    if (!snap) throw new Error(`Cannot resolve product type for bill item ${it.id}`)
    out.set(it.id, { ...it, productType: snap.productType, trackStock: snap.trackStock })
  }
  return out
}

/** Maps a projection item to a `bill_item` insert row. `overrides` replaces any column of the default mapping. */
export function buildBillItemInsertRow(args: {
  tenantId: string
  outletId: string
  billId: string
  item: BillProjectionItem
  overrides?: Partial<BillItemInsertRow>
}): BillItemInsertRow {
  const { item } = args
  const typeSnap = requireSnapshot(item)
  return {
    id: item.id,
    tenantId: args.tenantId,
    outletId: args.outletId,
    billId: args.billId,
    lineNo: item.lineNo,
    skuId: item.skuId,
    uomId: item.uomId,
    skuCode: item.skuCode,
    itemName: item.itemName,
    uomCode: item.uomCode,
    qty: item.qty,
    conversionFactor: item.conversionFactor,
    unitPrice: item.unitPrice,
    priceSource: item.priceSource,
    isOpenPrice: item.isOpenPrice,
    taxable: item.taxable,
    productType: typeSnap.productType,
    trackStock: typeSnap.trackStock,
    discountType: item.discountType,
    discountPct: item.discountPct,
    discountInput: item.discountInput,
    discountApprovedBy: item.discountApprovedBy,
    note: item.note,
    status: item.status,
    voidReasonCode: item.voidReasonCode,
    voidReasonText: item.voidReasonText,
    createdEventId: item.createdEventId,
    ...args.overrides,
  }
}

export function buildBillItemModifierInsertRows(args: {
  tenantId: string
  billItemId: string
  modifiers: readonly BillProjectionItemModifier[]
}): BillItemModifierInsertRow[] {
  return args.modifiers.map((m) => ({
    id: newBillRepoId(),
    tenantId: args.tenantId,
    billItemId: args.billItemId,
    modifierId: m.modifierId,
    name: m.name,
    priceDelta: m.priceDelta,
    qty: m.qty,
  }))
}

const INSERT_CHUNK_SIZE = 500

/** Inserts in chunks so one statement stays far below the 65535 bind-parameter limit. */
export async function insertBillItemRows(
  tx: TenantTx,
  rows: readonly BillItemInsertRow[],
): Promise<void> {
  for (let i = 0; i < rows.length; i += INSERT_CHUNK_SIZE) {
    await tx.insert(billItem).values(rows.slice(i, i + INSERT_CHUNK_SIZE))
  }
}

export async function insertBillItemModifierRows(
  tx: TenantTx,
  rows: readonly BillItemModifierInsertRow[],
): Promise<void> {
  for (let i = 0; i < rows.length; i += INSERT_CHUNK_SIZE) {
    await tx.insert(billItemModifier).values(rows.slice(i, i + INSERT_CHUNK_SIZE))
  }
}

/** Deletes every modifier row of the given bill items, in chunks (modifiers are replaced as a whole set). */
export async function deleteBillItemModifiersByItemIds(
  tx: TenantTx,
  tenantId: string,
  billItemIds: readonly string[],
): Promise<void> {
  for (let i = 0; i < billItemIds.length; i += INSERT_CHUNK_SIZE) {
    await tx
      .delete(billItemModifier)
      .where(
        and(
          eq(billItemModifier.tenantId, tenantId),
          inArray(billItemModifier.billItemId, billItemIds.slice(i, i + INSERT_CHUNK_SIZE) as string[]),
        ),
      )
  }
}

export async function lockBillForUpdate(
  tx: TenantTx,
  tenantId: string,
  billId: string,
): Promise<BillRow | null> {
  const rows = await tx
    .select()
    .from(bill)
    .where(and(eq(bill.tenantId, tenantId), eq(bill.id, billId)))
    .for('update')
    .limit(1)
  return rows[0] ? mapBillRow(rows[0]) : null
}

/**
 * Locks multiple bills in deterministic ascending UUID order to avoid cross-transaction deadlocks.
 */
export async function lockBillsForUpdate(
  tx: TenantTx,
  tenantId: string,
  billIds: readonly string[],
): Promise<Map<string, BillRow>> {
  const sorted = [...new Set(billIds)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const out = new Map<string, BillRow>()
  if (sorted.length === 0) return out
  const rows = await tx
    .select()
    .from(bill)
    .where(and(eq(bill.tenantId, tenantId), inArray(bill.id, sorted)))
    .orderBy(asc(bill.id))
    .for('update')
  for (const r of rows) {
    out.set(r.id, mapBillRow(r))
  }
  return out
}

export async function readBillLastEventSeq(
  tx: TenantTx,
  tenantId: string,
  billId: string,
): Promise<number | null> {
  const rows = await tx
    .select({ lastEventSeq: bill.lastEventSeq })
    .from(bill)
    .where(and(eq(bill.tenantId, tenantId), eq(bill.id, billId)))
    .limit(1)
  return rows[0]?.lastEventSeq ?? null
}

type BillItemSelectRow = typeof billItem.$inferSelect

/** Pure mapping from DB rows to the projection state (no queries). */
function buildBillProjectionState(
  row: BillRow,
  itemRows: readonly BillItemSelectRow[],
  modByItem: ReadonlyMap<string, BillProjectionItemModifier[]>,
): BillProjectionState {
  const items = new Map<string, BillProjectionItem>()
  for (const it of itemRows) {
    items.set(it.id, {
      id: it.id,
      lineNo: it.lineNo,
      skuId: it.skuId,
      uomId: it.uomId,
      skuCode: it.skuCode,
      itemName: it.itemName,
      uomCode: it.uomCode,
      qty: it.qty,
      conversionFactor: it.conversionFactor,
      unitPrice: it.unitPrice,
      priceSource: it.priceSource as PriceSource,
      isOpenPrice: it.isOpenPrice,
      taxable: it.taxable,
      productType: it.productType as ProductType,
      trackStock: it.trackStock,
      discountType: (it.discountType as DiscountType | null) ?? null,
      discountPct: it.discountPct,
      discountInput: it.discountInput,
      discountApprovedBy: it.discountApprovedBy,
      note: it.note,
      status: it.status as BillItemStatus,
      voidReasonCode: it.voidReasonCode,
      voidReasonText: it.voidReasonText,
      createdEventId: it.createdEventId,
      modifiers: modByItem.get(it.id) ?? [],
    })
  }

  return {
    billId: row.id,
    status: row.status,
    tableId: row.tableId,
    billRef: row.billRef,
    leaseDeviceId: row.leaseDeviceId,
    leaseRegisterId: row.leaseRegisterId,
    handoverStatus: row.handoverStatus,
    handoverTargetRegisterId: row.handoverTargetRegisterId,
    handoverEventId: row.handoverEventId,
    handoverRequestedAt: row.handoverRequestedAt,
    prebillSeq: row.prebillSeq,
    prebillPrintedAt: row.prebillPrintedAt,
    lastContentSeq: row.lastContentSeq,
    splitMode: row.splitMode,
    billDiscountType: row.billDiscountType,
    billDiscountPct: row.billDiscountPct,
    billDiscountInput: row.billDiscountInput,
    billDiscountApprovedBy: row.billDiscountApprovedBy,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    lastEventSeq: row.lastEventSeq,
    lastEventAt: row.lastEventAt,
    closedAt: row.closedAt,
    items,
    appliedEventIds: new Set(),
  }
}

/** Loads the projection state of many bills with two queries (items, modifiers) regardless of the bill count. */
export async function loadBillProjectionStates(
  tx: TenantTx,
  tenantId: string,
  rows: readonly BillRow[],
): Promise<Map<string, BillProjectionState>> {
  const out = new Map<string, BillProjectionState>()
  if (rows.length === 0) return out

  const itemRows = await tx
    .select()
    .from(billItem)
    .where(
      and(eq(billItem.tenantId, tenantId), inArray(billItem.billId, rows.map((r) => r.id))),
    )
  const itemsByBill = new Map<string, BillItemSelectRow[]>()
  for (const it of itemRows) {
    const list = itemsByBill.get(it.billId)
    if (list) list.push(it)
    else itemsByBill.set(it.billId, [it])
  }

  const modByItem = new Map<string, BillProjectionItemModifier[]>()
  if (itemRows.length > 0) {
    const modRows = await tx
      .select()
      .from(billItemModifier)
      .where(
        and(
          eq(billItemModifier.tenantId, tenantId),
          inArray(billItemModifier.billItemId, itemRows.map((it) => it.id)),
        ),
      )
    for (const m of modRows) {
      let list = modByItem.get(m.billItemId)
      if (!list) {
        list = []
        modByItem.set(m.billItemId, list)
      }
      list.push({
        modifierId: m.modifierId,
        name: m.name,
        priceDelta: m.priceDelta,
        qty: m.qty,
      })
    }
  }

  for (const row of rows) {
    out.set(row.id, buildBillProjectionState(row, itemsByBill.get(row.id) ?? [], modByItem))
  }
  return out
}

export async function loadBillProjectionState(
  tx: TenantTx,
  tenantId: string,
  row: BillRow,
): Promise<BillProjectionState> {
  const states = await loadBillProjectionStates(tx, tenantId, [row])
  return states.get(row.id)!
}

export async function loadExistingBillEventIds(
  tx: TenantTx,
  tenantId: string,
  eventIds: readonly string[],
): Promise<Map<string, { billId: string; billSeq: number }>> {
  const out = new Map<string, { billId: string; billSeq: number }>()
  if (eventIds.length === 0) return out
  const rows = await tx
    .select({ id: billEvent.id, billId: billEvent.billId, billSeq: billEvent.billSeq })
    .from(billEvent)
    .where(and(eq(billEvent.tenantId, tenantId), inArray(billEvent.id, [...new Set(eventIds)])))
  for (const r of rows) {
    out.set(r.id, { billId: r.billId, billSeq: r.billSeq })
  }
  return out
}

export async function findBillEventSeqConflicts(
  tx: TenantTx,
  tenantId: string,
  billId: string,
  seqs: readonly number[],
): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  if (seqs.length === 0) return out
  const rows = await tx
    .select({ id: billEvent.id, billSeq: billEvent.billSeq })
    .from(billEvent)
    .where(
      and(
        eq(billEvent.tenantId, tenantId),
        eq(billEvent.billId, billId),
        inArray(billEvent.billSeq, [...new Set(seqs)]),
      ),
    )
  for (const r of rows) {
    out.set(r.billSeq, r.id)
  }
  return out
}

export async function findMissingTablesInOutlet(
  tx: TenantTx,
  tenantId: string,
  outletId: string,
  tableIds: readonly string[],
): Promise<string | null> {
  const uniqueIds = [...new Set(tableIds)]
  if (uniqueIds.length === 0) return null
  const found = await tx
    .select({ id: fnbTable.id })
    .from(fnbTable)
    .where(
      and(
        eq(fnbTable.tenantId, tenantId),
        eq(fnbTable.outletId, outletId),
        inArray(fnbTable.id, uniqueIds),
        isNull(fnbTable.deletedAt),
      ),
    )
  const set = new Set(found.map((t) => t.id))
  for (const id of uniqueIds) {
    if (!set.has(id)) return id
  }
  return null
}

export async function insertInitialBillRow(
  tx: TenantTx,
  params: {
    billId: string
    tenantId: string
    outletId: string
    registerId: string
    deviceId: string
    tableId: string
    billRef: string
    createdBy: string
    createdAtDevice: string
    clockOffsetMs: number
    occurredAt: string
    businessDate: string
    outletTimezone: 'Asia/Jakarta' | 'Asia/Makassar' | 'Asia/Jayapura'
    receivedAtIso: string
    commandId: string
    schemaVersion: number
    appVersion: string | null
  },
): Promise<void> {
  await tx.insert(bill).values({
    id: params.billId,
    tenantId: params.tenantId,
    outletId: params.outletId,
    registerId: params.registerId,
    deviceId: params.deviceId,
    createdBy: params.createdBy,
    createdAtDevice: params.createdAtDevice,
    clockOffsetMs: params.clockOffsetMs,
    occurredAt: params.occurredAt,
    businessDate: params.businessDate,
    outletTimezone: params.outletTimezone,
    receivedAt: params.receivedAtIso,
    commandId: params.commandId,
    schemaVersion: params.schemaVersion,
    appVersion: params.appVersion,
    tableId: params.tableId,
    billRef: params.billRef,
    status: 'OPEN',
    leaseDeviceId: params.deviceId,
    leaseRegisterId: params.registerId,
    handoverStatus: 'NONE',
    lastContentSeq: 0,
    lastEventSeq: 0,
    lastEventAt: params.receivedAtIso,
  })
}

export interface BillEventInsertRow {
  readonly id: string
  readonly tenantId: string
  readonly outletId: string
  readonly billId: string
  readonly billSeq: number
  readonly deviceId: string
  readonly registerId: string
  readonly deviceSeq: number
  readonly staffId: string
  readonly eventType: string
  readonly payload: Record<string, unknown>
  readonly reasonCode: string | null
  readonly reasonText: string | null
  readonly originBillId: string | null
  readonly originEventIds: string[] | null
  readonly targetRegisterId: string | null
  readonly handoverEventId: string | null
  readonly createdAtDevice: string
  readonly clockOffsetMs: number
  readonly occurredAt: string
  readonly businessDate: string
  readonly receivedAt: string
  readonly commandId: string
  readonly schemaVersion: number
  readonly appVersion: string | null
}

export async function insertBillEvents(
  tx: TenantTx,
  rows: readonly BillEventInsertRow[],
): Promise<void> {
  if (rows.length === 0) return
  await tx
    .insert(billEvent)
    .values(
      rows.map((r) => ({
        id: r.id,
        tenantId: r.tenantId,
        outletId: r.outletId,
        billId: r.billId,
        billSeq: r.billSeq,
        deviceId: r.deviceId,
        registerId: r.registerId,
        deviceSeq: r.deviceSeq,
        staffId: r.staffId,
        eventType: r.eventType,
        payload: r.payload,
        reasonCode: r.reasonCode,
        reasonText: r.reasonText,
        originBillId: r.originBillId,
        originEventIds: r.originEventIds,
        targetRegisterId: r.targetRegisterId,
        handoverEventId: r.handoverEventId,
        createdAtDevice: r.createdAtDevice,
        clockOffsetMs: r.clockOffsetMs,
        occurredAt: r.occurredAt,
        businessDate: r.businessDate,
        receivedAt: r.receivedAt,
        commandId: r.commandId,
        schemaVersion: r.schemaVersion,
        appVersion: r.appVersion,
      })),
    )
    .onConflictDoNothing({ target: billEvent.id })
}

export async function persistBillProjectionDiff(
  tx: TenantTx,
  params: {
    tenantId: string
    outletId: string
    prevState: BillProjectionState
    nextState: BillProjectionState
    receivedAtIso: string
    hasPrebillPrinted: boolean
  },
): Promise<BillProjectionState> {
  const { tenantId, outletId, prevState, nextState, receivedAtIso, hasPrebillPrinted } = params

  await tx
    .update(bill)
    .set({
      tableId: nextState.tableId!,
      billRef: nextState.billRef!,
      status: nextState.status,
      handoverStatus: nextState.handoverStatus,
      handoverTargetRegisterId: nextState.handoverTargetRegisterId,
      handoverEventId: nextState.handoverEventId,
      handoverRequestedAt: nextState.handoverRequestedAt,
      prebillSeq: nextState.prebillSeq,
      prebillPrintedAt: hasPrebillPrinted ? receivedAtIso : nextState.prebillPrintedAt,
      lastContentSeq: nextState.lastContentSeq,
      billDiscountType: nextState.billDiscountType,
      billDiscountPct: nextState.billDiscountPct,
      billDiscountInput: nextState.billDiscountInput,
      billDiscountApprovedBy: nextState.billDiscountApprovedBy,
      customerName: nextState.customerName,
      customerPhone: nextState.customerPhone,
      lastEventSeq: nextState.lastEventSeq,
      lastEventAt: receivedAtIso,
      closedAt: nextState.status === 'CANCELED' ? receivedAtIso : nextState.closedAt,
    })
    .where(and(eq(bill.tenantId, tenantId), eq(bill.id, nextState.billId)))

  const resolvedItems = await resolveItemTypeSnapshots(tx, tenantId, nextState.items)

  const newItemRows: BillItemInsertRow[] = []
  const newItemModifierRows: BillItemModifierInsertRow[] = []
  const modifierReplacedItemIds: string[] = []
  for (const [itemId, nextItem] of resolvedItems.entries()) {
    const prevItem = prevState.items.get(itemId)
    if (!prevItem) {
      newItemRows.push(
        buildBillItemInsertRow({
          tenantId,
          outletId,
          billId: nextState.billId,
          item: nextItem,
        }),
      )
      newItemModifierRows.push(
        ...buildBillItemModifierInsertRows({
          tenantId,
          billItemId: nextItem.id,
          modifiers: nextItem.modifiers,
        }),
      )
      continue
    }

    if (prevItem !== nextItem) {
      await tx
        .update(billItem)
        .set({
          qty: nextItem.qty,
          unitPrice: nextItem.unitPrice,
          discountType: nextItem.discountType,
          discountPct: nextItem.discountPct,
          discountInput: nextItem.discountInput,
          discountApprovedBy: nextItem.discountApprovedBy,
          status: nextItem.status,
          voidReasonCode: nextItem.voidReasonCode,
          voidReasonText: nextItem.voidReasonText,
        })
        .where(and(eq(billItem.tenantId, tenantId), eq(billItem.id, nextItem.id)))

      if (prevItem.modifiers !== nextItem.modifiers) {
        modifierReplacedItemIds.push(nextItem.id)
        newItemModifierRows.push(
          ...buildBillItemModifierInsertRows({
            tenantId,
            billItemId: nextItem.id,
            modifiers: nextItem.modifiers,
          }),
        )
      }
    }
  }

  // Old modifier sets go first: the (bill_item_id, modifier_id) unique constraint forbids overlap with the new rows.
  await deleteBillItemModifiersByItemIds(tx, tenantId, modifierReplacedItemIds)
  await insertBillItemRows(tx, newItemRows)
  await insertBillItemModifierRows(tx, newItemModifierRows)
  // Callers continue from this state so the in-memory items match what was persisted (BR-CAT-044).
  return { ...nextState, items: resolvedItems }
}

export async function countOpenBillsOnTable(
  tx: TenantTx,
  tenantId: string,
  outletId: string,
  tableId: string,
): Promise<number> {
  // Siblings sharing the same parent_bill_id are split bills, not accidental duplicate bills.
  const res = await tx.execute<{ cnt: number }>(sql`
    SELECT count(DISTINCT COALESCE(parent_bill_id, id))::int AS cnt
    FROM bill
    WHERE tenant_id = ${tenantId}::uuid
      AND outlet_id = ${outletId}::uuid
      AND table_id = ${tableId}::uuid
      AND status = 'OPEN'
  `)
  return Number(res.rows[0]?.cnt ?? 0)
}

/** Number of OPEN bills of the tenant across all outlets; checked before a move to RETAIL. */
export async function countOpenBills(tx: TenantTx, tenantId: string): Promise<number> {
  const res = await tx.execute<{ cnt: number }>(sql`
    SELECT count(*)::int AS cnt
    FROM bill
    WHERE tenant_id = ${tenantId}::uuid
      AND status = 'OPEN'
  `)
  return Number(res.rows[0]?.cnt ?? 0)
}

/** OPEN bills of one outlet (guards outlet settings changes). */
export async function countOpenBillsInOutlet(
  tx: TenantTx,
  tenantId: string,
  outletId: string,
): Promise<number> {
  const res = await tx.execute<{ cnt: number }>(sql`
    SELECT count(*)::int AS cnt
    FROM bill
    WHERE tenant_id = ${tenantId}::uuid
      AND outlet_id = ${outletId}::uuid
      AND status = 'OPEN'
  `)
  return Number(res.rows[0]?.cnt ?? 0)
}

/** OPEN bills currently leased by a single register (BR-TNT-006 deactivation warning). */
export async function countOpenBillsOnRegister(
  tx: TenantTx,
  tenantId: string,
  registerId: string,
): Promise<number> {
  const res = await tx.execute<{ cnt: number }>(sql`
    SELECT count(*)::int AS cnt
    FROM bill
    WHERE tenant_id = ${tenantId}::uuid
      AND lease_register_id = ${registerId}::uuid
      AND status = 'OPEN'
  `)
  return Number(res.rows[0]?.cnt ?? 0)
}

export async function updateBillHandoverPending(
  tx: TenantTx,
  params: {
    tenantId: string
    billId: string
    targetRegisterId: string
    handoverEventId: string
    nextSeq: number
    nowIso: string
  },
): Promise<void> {
  await tx
    .update(bill)
    .set({
      handoverStatus: 'PENDING',
      handoverTargetRegisterId: params.targetRegisterId,
      handoverEventId: params.handoverEventId,
      handoverRequestedAt: params.nowIso,
      lastEventSeq: params.nextSeq,
      lastEventAt: params.nowIso,
    })
    .where(and(eq(bill.tenantId, params.tenantId), eq(bill.id, params.billId)))
}

export async function updateBillHandoverAccepted(
  tx: TenantTx,
  params: {
    tenantId: string
    billId: string
    leaseDeviceId: string
    leaseRegisterId: string
    nextSeq: number
    nowIso: string
  },
): Promise<void> {
  await tx.execute(sql`SET LOCAL app.bill_lease_change = 'on'`)
  await tx
    .update(bill)
    .set({
      leaseDeviceId: params.leaseDeviceId,
      leaseRegisterId: params.leaseRegisterId,
      handoverStatus: 'NONE',
      handoverTargetRegisterId: null,
      handoverEventId: null,
      handoverRequestedAt: null,
      lastEventSeq: params.nextSeq,
      lastEventAt: params.nowIso,
    })
    .where(and(eq(bill.tenantId, params.tenantId), eq(bill.id, params.billId)))
}

export async function updateBillHandoverCanceled(
  tx: TenantTx,
  params: {
    tenantId: string
    billId: string
    nextSeq: number
    nowIso: string
  },
): Promise<void> {
  await tx
    .update(bill)
    .set({
      handoverStatus: 'NONE',
      handoverTargetRegisterId: null,
      handoverEventId: null,
      handoverRequestedAt: null,
      lastEventSeq: params.nextSeq,
      lastEventAt: params.nowIso,
    })
    .where(and(eq(bill.tenantId, params.tenantId), eq(bill.id, params.billId)))
}

export async function getBillForPayment(
  tx: TenantTx,
  tenantId: string,
  billId: string,
): Promise<{
  readonly id: string
  readonly outletId: string
  readonly billRef: string
  readonly status: string
  readonly leaseDeviceId: string
  readonly leaseRegisterId: string
  readonly handoverStatus: string
  readonly splitMode: string | null
  readonly parentBillId: string | null
  readonly shareIndex: number | null
  readonly shareCount: number | null
  readonly siblingBillIds: readonly string[]
} | null> {
  const row = await lockBillForUpdate(tx, tenantId, billId)
  if (!row) return null
  let siblingBillIds: string[] = []
  if (row.parentBillId !== null) {
    const siblings = await tx
      .select({ id: bill.id })
      .from(bill)
      .where(and(eq(bill.tenantId, tenantId), eq(bill.parentBillId, row.parentBillId)))
    siblingBillIds = siblings.map((s) => s.id)
  }
  return {
    id: row.id,
    outletId: row.outletId,
    billRef: row.billRef,
    status: row.status,
    leaseDeviceId: row.leaseDeviceId,
    leaseRegisterId: row.leaseRegisterId,
    handoverStatus: row.handoverStatus,
    splitMode: row.splitMode,
    parentBillId: row.parentBillId,
    shareIndex: row.shareIndex,
    shareCount: row.shareCount,
    siblingBillIds,
  }
}

export async function markBillPaid(
  tx: TenantTx,
  tenantId: string,
  billId: string,
  nowIso: string,
): Promise<void> {
  const updated = await tx
    .update(bill)
    .set({
      status: 'PAID',
      closedAt: nowIso,
      lastEventAt: nowIso,
    })
    .where(and(eq(bill.tenantId, tenantId), eq(bill.id, billId)))
    .returning({ parentBillId: bill.parentBillId })

  const parentBillId = updated[0]?.parentBillId ?? null
  if (parentBillId !== null) {
    await closeSplitParentIfAllChildrenSettled(tx, tenantId, parentBillId, nowIso)
  }
}

export async function closeSplitParentIfAllChildrenSettled(
  tx: TenantTx,
  tenantId: string,
  parentBillId: string,
  nowIso: string,
): Promise<boolean> {
  const parentRow = await lockBillForUpdate(tx, tenantId, parentBillId)
  if (!parentRow || parentRow.status !== 'SPLIT') {
    return false
  }
  const openCountRes = await tx.execute<{ cnt: number }>(sql`
    SELECT count(*)::int AS cnt
    FROM bill
    WHERE tenant_id = ${tenantId}::uuid
      AND parent_bill_id = ${parentBillId}::uuid
      AND status = 'OPEN'
  `)
  const remainingOpen = Number(openCountRes.rows[0]?.cnt ?? 0)
  if (remainingOpen > 0) {
    return false
  }
  await tx
    .update(bill)
    .set({
      status: 'CLOSED_BY_SPLIT',
      closedAt: nowIso,
      lastEventAt: nowIso,
    })
    .where(and(eq(bill.tenantId, tenantId), eq(bill.id, parentBillId)))
  return true
}

export function envelopeToInsertRow(
  evt: BillEventEnvelopeV1 | BillEventEnvelopeV2,
  ctx: { tenantId: string; outletId: string; commandId: string; receivedAtIso: string; appVersion: string | null },
): BillEventInsertRow {
  return {
    id: evt.id,
    tenantId: ctx.tenantId,
    outletId: ctx.outletId,
    billId: evt.bill_id,
    billSeq: evt.bill_seq,
    deviceId: evt.device_id,
    registerId: evt.register_id,
    deviceSeq: evt.device_seq,
    staffId: evt.staff_id,
    eventType: evt.event_type,
    payload: evt.payload,
    reasonCode: evt.reason_code ?? null,
    reasonText: evt.reason_text ?? null,
    originBillId: evt.origin_bill_id ?? null,
    originEventIds: evt.origin_event_ids ?? null,
    targetRegisterId: evt.target_register_id ?? null,
    handoverEventId: evt.handover_event_id ?? null,
    createdAtDevice: evt.created_at_device,
    clockOffsetMs: evt.clock_offset_ms,
    occurredAt: evt.occurred_at,
    businessDate: evt.business_date,
    receivedAt: ctx.receivedAtIso,
    commandId: ctx.commandId,
    schemaVersion: evt.schema_version,
    appVersion: evt.app_version ?? ctx.appVersion,
  }
}

/** OPEN bills holding an ACTIVE item for one of the SKUs, ordered by bill_ref (BR-CAT-042). */
export async function listOpenBillsWithSkus(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<Array<{ billId: string; billRef: string; tableCode: string }>> {
  if (skuIds.length === 0) return []
  const rows = await tx
    .selectDistinct({ billId: bill.id, billRef: bill.billRef, tableCode: fnbTable.code })
    .from(billItem)
    .innerJoin(bill, and(eq(bill.tenantId, billItem.tenantId), eq(bill.id, billItem.billId)))
    .innerJoin(fnbTable, and(eq(fnbTable.tenantId, bill.tenantId), eq(fnbTable.id, bill.tableId)))
    .where(
      and(
        eq(billItem.tenantId, tenantId),
        inArray(billItem.skuId, [...skuIds]),
        eq(billItem.status, 'ACTIVE'),
        eq(bill.status, 'OPEN'),
      ),
    )
    .orderBy(asc(bill.billRef))
  return rows.map((r) => ({ billId: r.billId, billRef: r.billRef ?? '', tableCode: r.tableCode }))
}
