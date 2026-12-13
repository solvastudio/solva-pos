import type { Table, Transaction } from 'dexie'
import {
  SCHEMA_VERSION,
  type AppendBillEventsPayloadV2,
  type BillSplitChildSpec,
} from '~/lib/contracts'
import { allocateLR, parseQty, toMoney, ZERO } from '~/lib/kernel'
import { calcLineDiscount, calcLineGross } from '~/lib/sales-calc'
import type { BillEventEnvelopeV2 } from '~/modules/fnb/shared'
import type { SolvaDb } from '../db/solva-db'
import type {
  BillEventRecord,
  BillItemModifierRecord,
  BillItemRecord,
  BillRecord,
  LocalCounterRow,
} from '../db/types'
import { canEditBill } from '../domain/bill-guards'
import { BillRepoError, readEnvForBillAction, type BillMutationDeps } from './bill.repo'
import { billSeqCounterKey, DEVICE_SEQ_KEY, nextSeq } from './counter.repo'
import { enqueueCommand } from './outbox.repo'
import { kickActiveSync } from '../sync'

export interface LocalSplitChildRequest {
  readonly childBillRef?: string
  readonly tableId?: string
  readonly shareIndex?: number | null
  readonly shareCount?: number | null
  readonly customerName?: string | null
  readonly customerPhone?: string | null
  readonly items: readonly {
    readonly sourceBillItemId: string
    readonly lineNo: number
    readonly qty: string
  }[]
}

interface SplitBillInput {
  parentBillId: string
  splitMode: 'ITEM' | 'QTY' | 'EQUAL'
  children: readonly LocalSplitChildRequest[]
  staffId: string
}

type BillEnv = Awaited<ReturnType<typeof readEnvForBillAction>>

interface SplittableBill {
  parent: BillRecord
  activeItems: ReadonlyMap<string, BillItemRecord>
  modifiersByItem: ReadonlyMap<string, BillItemModifierRecord[]>
}

/** A child bill before it is written: its new ids plus the spec that goes into the BILL_SPLIT event. */
interface PlannedChild {
  billId: string
  eventId: string
  deviceSeq: number
  billRef: string
  tableId: string
  spec: BillSplitChildSpec
}

/** Line discount per new item id; null = the item has no nominal discount. */
type LineDiscounts = ReadonlyMap<string, number | null>

/** Reads the bill to split with its active items and modifiers; throws when it cannot be split. */
async function loadSplittableBill(
  tx: Transaction,
  parentBillId: string,
  deviceId: string,
): Promise<SplittableBill> {
  const parent = await tx.table<BillRecord, string>('bill').get(parentBillId)
  if (!parent) throw new BillRepoError('BILL_NOT_FOUND', 'Parent bill not found')
  const edit = canEditBill(parent, deviceId)
  if (!edit.ok) throw new BillRepoError('CANNOT_EDIT', `Cannot split bill: ${edit.reason}`)
  if (parent.split_mode === 'EQUAL') {
    throw new BillRepoError('CANNOT_EDIT', 'Cannot split an equal-share bill again')
  }

  const items = await tx.table<BillItemRecord, string>('bill_item').where('bill_id').equals(parent.id).toArray()
  const activeItems = new Map(items.filter((it) => it.status === 'ACTIVE').map((it) => [it.id, it]))
  if (activeItems.size === 0) {
    throw new BillRepoError('CANNOT_EDIT', 'Cannot split a bill with no active items')
  }

  const modTable: Table<BillItemModifierRecord, string> = tx.table('bill_item_modifier')
  const itemIds = items.map((it) => it.id)
  const modifiers = itemIds.length > 0 ? await modTable.where('bill_item_id').anyOf(itemIds).toArray() : []
  const modifiersByItem = new Map<string, BillItemModifierRecord[]>()
  for (const m of modifiers) {
    const list = modifiersByItem.get(m.bill_item_id) ?? []
    list.push(m)
    modifiersByItem.set(m.bill_item_id, list)
  }
  return { parent, activeItems, modifiersByItem }
}

/** Gives every child bill and child item its id and reserves one device sequence number per child. */
async function planChildren(
  tx: Transaction,
  env: BillEnv,
  parent: BillRecord,
  input: SplitBillInput,
): Promise<PlannedChild[]> {
  const planned: PlannedChild[] = []
  for (let index = 0; index < input.children.length; index += 1) {
    const request = input.children[index]!
    const billId = env.newId()
    const eventId = env.newId()
    const deviceSeq = await nextSeq(tx, DEVICE_SEQ_KEY, {
      registerId: env.device.register_id,
      updatedAt: env.createdAtDevice,
    })
    const billRef = request.childBillRef ?? `${parent.bill_ref.slice(0, 24)}-${index + 1}`
    const items = request.items.map((it) => ({
      item_id: env.newId(),
      source_bill_item_id: it.sourceBillItemId,
      line_no: it.lineNo,
      qty: it.qty,
    }))
    planned.push({
      billId,
      eventId,
      deviceSeq,
      billRef,
      tableId: request.tableId ?? parent.table_id,
      spec: {
        child_bill_id: billId,
        child_event_id: eventId,
        child_device_seq: deviceSeq,
        child_bill_ref: billRef,
        ...(request.tableId ? { table_id: request.tableId } : {}),
        share_index: input.splitMode === 'EQUAL' ? index + 1 : null,
        share_count: input.splitMode === 'EQUAL' ? input.children.length : null,
        customer_name: request.customerName !== undefined ? request.customerName : parent.customer_name,
        customer_phone: request.customerPhone !== undefined ? request.customerPhone : parent.customer_phone,
        items,
      },
    })
  }
  return planned
}

/** A nominal line discount is shared among the pieces of its item, weighted by gross amount (matches server). */
function allocateLineDiscounts(
  activeItems: SplittableBill['activeItems'],
  specs: readonly BillSplitChildSpec[],
): LineDiscounts {
  const pieces = specs.flatMap((child) => child.items)
  const result = new Map<string, number | null>()
  for (const [sourceId, source] of activeItems) {
    const own = pieces.filter((p) => p.source_bill_item_id === sourceId)
    if (source.discount_type !== 'NOMINAL' || source.discount_input === null) {
      own.forEach((p) => result.set(p.item_id, null))
    } else if (own.length === 1) {
      result.set(own[0]!.item_id, source.discount_input)
    } else {
      const weights = own.map((p) => Math.max(1, calcLineGross(toMoney(source.unit_price), parseQty(p.qty))))
      const shares = allocateLR(toMoney(source.discount_input), weights)
      own.forEach((p, i) => result.set(p.item_id, shares[i]!))
    }
  }
  return result
}

/** A nominal bill discount is shared among the child bills, weighted by their net amounts (matches server). */
function allocateBillDiscounts(
  bill: SplittableBill,
  specs: readonly BillSplitChildSpec[],
  lineDiscounts: LineDiscounts,
): readonly (number | null)[] {
  const { parent, activeItems } = bill
  const nets = specs.map((child) => {
    let sum = 0
    for (const piece of child.items) {
      const source = activeItems.get(piece.source_bill_item_id)!
      const gross = calcLineGross(toMoney(source.unit_price), parseQty(piece.qty))
      const discount =
        source.discount_type === 'PERCENT' && source.discount_pct
          ? calcLineDiscount(gross, { kind: 'PERCENT', percent: source.discount_pct })
          : source.discount_type === 'NOMINAL'
            ? calcLineDiscount(gross, { kind: 'NOMINAL', amount: toMoney(lineDiscounts.get(piece.item_id) ?? 0) })
            : ZERO
      sum += gross - discount
    }
    return sum
  })
  const totalNet = nets.reduce((a, b) => a + b, 0)
  const capped = toMoney(Math.min(parent.bill_discount_input!, totalNet))
  return totalNet > 0 && capped > 0 ? allocateLR(capped, nets) : specs.map(() => 0)
}

/** Writes the BILL_SPLIT event, marks the parent SPLIT and, unless the split is EQUAL, its items MOVED. */
async function closeParentBill(
  tx: Transaction,
  env: BillEnv,
  bill: SplittableBill,
  input: SplitBillInput,
  specs: BillSplitChildSpec[],
): Promise<{ updatedParent: BillRecord; splitEvent: BillEventEnvelopeV2 }> {
  const { parent, activeItems } = bill
  const parentSeq = await nextSeq(tx, billSeqCounterKey(parent.id), {
    registerId: env.device.register_id,
    docType: 'BILL_SEQ',
    updatedAt: env.createdAtDevice,
  })
  const deviceSeq = await nextSeq(tx, DEVICE_SEQ_KEY, {
    registerId: env.device.register_id,
    updatedAt: env.createdAtDevice,
  })
  const splitEvent: BillEventEnvelopeV2 = {
    id: env.newId(),
    bill_id: parent.id,
    bill_seq: parentSeq,
    device_id: env.device.device_id,
    register_id: env.device.register_id,
    device_seq: deviceSeq,
    staff_id: input.staffId,
    event_type: 'BILL_SPLIT',
    payload: { split_mode: input.splitMode, children: specs },
    created_at_device: env.createdAtDevice,
    clock_offset_ms: env.offsetMs,
    occurred_at: env.occurredAt,
    business_date: env.businessDate,
    schema_version: SCHEMA_VERSION,
    app_version: env.appVersion,
  }
  await tx.table<BillEventRecord, string>('bill_event').add({
    ...splitEvent,
    reason_code: null,
    reason_text: null,
    app_version: splitEvent.app_version ?? null,
  })

  const updatedParent: BillRecord = {
    ...parent,
    status: 'SPLIT',
    handover_status: 'NONE',
    handover_target_register_id: null,
    handover_event_id: null,
    handover_requested_at: null,
    split_mode: input.splitMode === 'EQUAL' ? null : input.splitMode,
    last_event_seq: parentSeq,
    last_event_at: env.occurredAt,
    sync_status: 'PENDING',
  }
  await tx.table<BillRecord, string>('bill').put(updatedParent)

  if (input.splitMode !== 'EQUAL') {
    for (const id of activeItems.keys()) {
      await tx.table<BillItemRecord, string>('bill_item').update(id, { status: 'MOVED' })
    }
  }
  return { updatedParent, splitEvent }
}

function buildChildBill(
  env: BillEnv,
  parent: BillRecord,
  child: PlannedChild,
  input: SplitBillInput,
  billDiscount: number | null,
): BillRecord {
  return {
    id: child.billId,
    tenant_id: parent.tenant_id,
    outlet_id: parent.outlet_id,
    register_id: env.device.register_id,
    device_id: env.device.device_id,
    table_id: child.tableId,
    bill_ref: child.billRef,
    status: 'OPEN',
    lease_device_id: env.device.device_id,
    lease_register_id: env.device.register_id,
    handover_status: 'NONE',
    handover_target_register_id: null,
    handover_event_id: null,
    handover_requested_at: null,
    prebill_seq: null,
    prebill_printed_at: null,
    last_content_seq: 1,
    is_awaiting_payment: false,
    split_mode: input.splitMode,
    parent_bill_id: parent.id,
    share_index: child.spec.share_index ?? null,
    share_count: child.spec.share_count ?? null,
    bill_discount_type: parent.bill_discount_type,
    bill_discount_pct: parent.bill_discount_pct,
    bill_discount_input: parent.bill_discount_type === 'NOMINAL' ? (billDiscount ?? 0) : null,
    bill_discount_approved_by: parent.bill_discount_approved_by,
    customer_name: child.spec.customer_name ?? null,
    customer_phone: child.spec.customer_phone ?? null,
    last_event_seq: 1,
    last_event_at: env.occurredAt,
    created_by: input.staffId,
    created_at_device: env.createdAtDevice,
    occurred_at: env.occurredAt,
    business_date: env.businessDate,
    outlet_timezone: parent.outlet_timezone ?? env.outlet.timezone,
    closed_at: null,
    sync_status: 'PENDING',
  }
}

/** The part of a parent item that moves to a child bill. */
function buildChildItem(
  source: BillItemRecord,
  piece: BillSplitChildSpec['items'][number],
  child: PlannedChild,
  lineDiscounts: LineDiscounts,
): BillItemRecord {
  return {
    id: piece.item_id,
    bill_id: child.billId,
    line_no: piece.line_no,
    product_id: source.product_id ?? null,
    sku_id: source.sku_id,
    uom_id: source.uom_id,
    sku_code: source.sku_code,
    item_name: source.item_name,
    uom_code: source.uom_code,
    qty: piece.qty,
    conversion_factor: source.conversion_factor,
    unit_price: source.unit_price,
    price_source: source.price_source,
    is_open_price: source.is_open_price,
    taxable: source.taxable,
    product_type: source.product_type ?? null,
    track_stock: source.track_stock ?? null,
    discount_type: source.discount_type,
    discount_pct: source.discount_pct,
    discount_input: source.discount_type === 'NOMINAL' ? (lineDiscounts.get(piece.item_id) ?? 0) : null,
    discount_approved_by: source.discount_approved_by,
    note: source.note,
    status: 'ACTIVE',
    void_reason_code: null,
    void_reason_text: null,
    created_event_id: child.eventId,
  }
}

/** Writes one child bill: its sequence counter, bill row, BILL_OPENED event, items and modifiers. */
async function writeChildBill(
  tx: Transaction,
  env: BillEnv,
  childBill: BillRecord,
  child: PlannedChild,
  source: SplittableBill,
  lineDiscounts: LineDiscounts,
): Promise<void> {
  await tx.table<LocalCounterRow, string>('local_counter').put({
    key: billSeqCounterKey(child.billId),
    register_id: env.device.register_id,
    doc_type: 'BILL_SEQ',
    period: null,
    last_seq: 1,
    updated_at: env.createdAtDevice,
  })
  await tx.table<BillRecord, string>('bill').put(childBill)
  await tx.table<BillEventRecord, string>('bill_event').add({
    id: child.eventId,
    bill_id: child.billId,
    bill_seq: 1,
    device_id: env.device.device_id,
    register_id: env.device.register_id,
    device_seq: child.deviceSeq,
    staff_id: childBill.created_by,
    event_type: 'BILL_OPENED',
    payload: {
      table_id: child.tableId,
      bill_ref: child.billRef,
      ...(childBill.outlet_timezone ? { outlet_timezone: childBill.outlet_timezone } : {}),
    },
    reason_code: null,
    reason_text: null,
    created_at_device: env.createdAtDevice,
    clock_offset_ms: env.offsetMs,
    occurred_at: env.occurredAt,
    business_date: env.businessDate,
    schema_version: SCHEMA_VERSION,
    app_version: env.appVersion,
  })

  for (const piece of child.spec.items) {
    const item = source.activeItems.get(piece.source_bill_item_id)!
    await tx.table<BillItemRecord, string>('bill_item').put(buildChildItem(item, piece, child, lineDiscounts))
    const modifiers = source.modifiersByItem.get(item.id) ?? []
    if (modifiers.length > 0) {
      await tx.table<BillItemModifierRecord, string>('bill_item_modifier').bulkPut(
        modifiers.map((m) => ({
          id: `${piece.item_id}:${m.modifier_id}`,
          bill_item_id: piece.item_id,
          modifier_id: m.modifier_id,
          name: m.name,
          price_delta: m.price_delta,
          qty: m.qty,
        })),
      )
    }
  }
}

/**
 * Atomically splits an open local bill into 2..12 child bills in IndexedDB + queues `AppendBillEvents` (BILL_SPLIT).
 */
export async function splitBillLocal(
  db: SolvaDb,
  input: SplitBillInput,
  deps: BillMutationDeps = {},
): Promise<{ parent: BillRecord; children: BillRecord[]; event: BillEventEnvelopeV2 }> {
  if (input.children.length < 2) {
    throw new BillRepoError('CANNOT_EDIT', 'Split requires at least 2 child bills')
  }
  const env = await readEnvForBillAction(db, deps)

  const result = await db.transaction(
    'rw',
    [db.bill, db.bill_item, db.bill_item_modifier, db.bill_event, db.outbox_command, db.local_counter],
    async (tx) => {
      const bill = await loadSplittableBill(tx, input.parentBillId, env.device.device_id)
      const planned = await planChildren(tx, env, bill.parent, input)
      const specs = planned.map((child) => child.spec)

      // An equal split shares the total, so no item or discount is divided.
      const isEqual = input.splitMode === 'EQUAL'
      const lineDiscounts: LineDiscounts = isEqual ? new Map() : allocateLineDiscounts(bill.activeItems, specs)
      const dividesBillDiscount =
        !isEqual && bill.parent.bill_discount_type === 'NOMINAL' && bill.parent.bill_discount_input !== null
      const billDiscounts = dividesBillDiscount
        ? allocateBillDiscounts(bill, specs, lineDiscounts)
        : specs.map(() => bill.parent.bill_discount_input)

      const { updatedParent, splitEvent } = await closeParentBill(tx, env, bill, input, specs)

      const children: BillRecord[] = []
      for (const [index, child] of planned.entries()) {
        const childBill = buildChildBill(env, bill.parent, child, input, billDiscounts[index] ?? null)
        await writeChildBill(tx, env, childBill, child, bill, lineDiscounts)
        children.push(childBill)
      }

      const payload: AppendBillEventsPayloadV2 = { bill_id: bill.parent.id, events: [splitEvent] }
      await enqueueCommand(tx, {
        id: env.newId(),
        type: 'AppendBillEvents',
        payload,
        schemaVersion: SCHEMA_VERSION,
        registerId: env.device.register_id,
        dependencyKey: `bill:${bill.parent.id}`,
        createdAtDevice: env.createdAtDevice,
      })

      return { parent: updatedParent, children, event: splitEvent }
    },
  )
  kickActiveSync()
  return result
}
