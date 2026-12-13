import { liveQuery, type Observable, type Table } from 'dexie'
import { SCHEMA_VERSION, type BillItemModifierInput } from '~/lib/contracts'
import { parseQty, qtyToBase, toMoney, type OutletTimezone } from '~/lib/kernel'
import { runtimeIdGenerator as defaultIdGen } from '~/lib/runtime-id'
import { computeModifierDeltaSum, type BillEventEnvelopeV2 } from '~/modules/fnb/shared'
import type { SolvaDb } from '../db/solva-db'
import type {
  BillEventRecord,
  BillItemModifierRecord,
  BillItemRecord,
  BillRecord,
  FnbTableRecord,
} from '../db/types'
import { DEVICE_SEQ_KEY, nextSeq } from './counter.repo'
import { canAddItem } from '../domain/bill-guards'
import { nextBillRef } from '../domain/bill-ref'
import type { ResolvedCartItem } from '../domain/cart'
import { enqueuePrintJob } from './print-job.repo'
import { BillRepoError } from './bill-errors'
import { appendLocalEventsTx, type BillMutationDeps } from './bill-local-write'

export { BillRepoError, type BillRepoErrorCode } from './bill-errors'

export interface LocalBillWithItems {
  readonly bill: BillRecord
  readonly items: readonly (BillItemRecord & { readonly modifiers: readonly BillItemModifierRecord[] })[]
}

export async function listLocalBills(db: SolvaDb): Promise<BillRecord[]> {
  return db.bill.toArray()
}

export function observeLocalBills(db: SolvaDb): Observable<BillRecord[]> {
  return liveQuery(() => db.bill.toArray())
}

export async function getLocalBillWithItems(
  db: SolvaDb,
  billId: string,
): Promise<LocalBillWithItems | null> {
  const bill = await db.bill.get(billId)
  if (!bill) return null
  const items = await db.bill_item.where('bill_id').equals(billId).sortBy('line_no')
  const itemIds = items.map((i) => i.id)
  const mods =
    itemIds.length > 0
      ? await db.bill_item_modifier.where('bill_item_id').anyOf(itemIds).toArray()
      : []
  const modsByItem = new Map<string, BillItemModifierRecord[]>()
  for (const m of mods) {
    const arr = modsByItem.get(m.bill_item_id) ?? []
    arr.push(m)
    modsByItem.set(m.bill_item_id, arr)
  }
  return {
    bill,
    items: items.map((it) => ({
      ...it,
      modifiers: modsByItem.get(it.id) ?? [],
    })),
  }
}

/** Batch form of `getLocalBillWithItems`: three queries (bills, items, modifiers) for any number of bills. */
export async function getLocalBillsWithItems(
  db: SolvaDb,
  billIds: readonly string[],
): Promise<Map<string, LocalBillWithItems>> {
  const out = new Map<string, LocalBillWithItems>()
  if (billIds.length === 0) return out
  const bills = (await db.bill.bulkGet([...billIds])).filter(
    (b): b is BillRecord => b !== undefined,
  )
  if (bills.length === 0) return out

  const items = await db.bill_item.where('bill_id').anyOf(bills.map((b) => b.id)).toArray()
  const mods =
    items.length > 0
      ? await db.bill_item_modifier.where('bill_item_id').anyOf(items.map((i) => i.id)).toArray()
      : []
  const modsByItem = new Map<string, BillItemModifierRecord[]>()
  for (const m of mods) {
    const arr = modsByItem.get(m.bill_item_id) ?? []
    arr.push(m)
    modsByItem.set(m.bill_item_id, arr)
  }
  const itemsByBill = new Map<string, BillItemRecord[]>()
  for (const it of items) {
    const arr = itemsByBill.get(it.bill_id) ?? []
    arr.push(it)
    itemsByBill.set(it.bill_id, arr)
  }
  for (const bill of bills) {
    const own = (itemsByBill.get(bill.id) ?? []).sort((a, b) => a.line_no - b.line_no)
    out.set(bill.id, {
      bill,
      items: own.map((it) => ({ ...it, modifiers: modsByItem.get(it.id) ?? [] })),
    })
  }
  return out
}

export function observeLocalBillWithItems(
  db: SolvaDb,
  billId: string,
): Observable<LocalBillWithItems | null> {
  return liveQuery(() => getLocalBillWithItems(db, billId))
}

export async function listBillEventsForBill(db: SolvaDb, billId: string): Promise<BillEventRecord[]> {
  const rows = await db.bill_event.where('bill_id').equals(billId).toArray()
  return rows.sort((a, b) => a.bill_seq - b.bill_seq)
}

export { readEnvForBillAction, type BillMutationDeps } from './bill-local-write'

export async function openBill(
  db: SolvaDb,
  input: {
    billId?: string
    tableId: string
    staffId: string
    customer?: { name?: string; phone?: string }
  },
  deps: BillMutationDeps = {},
): Promise<{ bill: BillRecord; event: BillEventEnvelopeV2 }> {
  const newId = deps.newId ?? (() => defaultIdGen.newId())
  const billId = input.billId ?? newId()

  const res = await appendLocalEventsTx(db, { ...deps, newId }, {
    billId,
    staffId: input.staffId,
    buildEvents: async ({ tx, prevState, baseBill, nextBillSeq, nextDeviceSeq, env }) => {
      if (prevState.status !== 'UNOPENED') {
        throw new BillRepoError('BILL_CLOSED', 'Bill already exists')
      }
      const table = (await tx.table<FnbTableRecord, string>('fnb_table').get(input.tableId))
      if (!table || table.deleted_at || !table.is_active) {
        throw new BillRepoError('TABLE_NOT_FOUND', 'Table not found')
      }
      const billRef = await nextBillRef(tx, {
        tableId: table.id,
        tableCode: table.code,
        deviceId: env.device.device_id,
        registerId: env.device.register_id,
        updatedAt: env.createdAtDevice,
      })
      const billSeq = await nextBillSeq()
      const deviceSeq = await nextDeviceSeq()
      const evt: BillEventEnvelopeV2 = {
        id: env.newId(),
        bill_id: billId,
        bill_seq: billSeq,
        device_id: env.device.device_id,
        register_id: env.device.register_id,
        device_seq: deviceSeq,
        staff_id: input.staffId,
        event_type: 'BILL_OPENED',
        payload: {
          table_id: table.id,
          bill_ref: billRef,
          outlet_timezone: env.outlet.timezone as OutletTimezone,
          ...(input.customer?.name ? { customer_name: input.customer.name.slice(0, 80) } : {}),
          ...(input.customer?.phone ? { customer_phone: input.customer.phone.slice(0, 20) } : {}),
        },
        created_at_device: env.createdAtDevice,
        clock_offset_ms: env.offsetMs,
        occurred_at: env.occurredAt,
        business_date: env.businessDate,
        schema_version: SCHEMA_VERSION,
        app_version: env.appVersion,
      }
      return { events: [evt], baseBill }
    },
  })
  return { bill: res.bill, event: res.events[0]! }
}

export async function addBillItem(
  db: SolvaDb,
  input: {
    billId: string
    itemId?: string
    item: ResolvedCartItem
    isAvailable: boolean
    qtyInput?: string
    openPriceOverride?: number
    modifiers?: readonly BillItemModifierInput[]
    note?: string | null
    staffId: string
  },
  deps: BillMutationDeps = {},
): Promise<{ bill: BillRecord; itemId: string; event: BillEventEnvelopeV2 }> {
  const availCheck = canAddItem(input.isAvailable)
  if (!availCheck.ok) {
    throw new BillRepoError('ITEM_UNAVAILABLE', 'Menu item is currently unavailable')
  }
  if (input.item.price.kind === 'NO_PRICE') {
    throw new BillRepoError('NO_PRICE', 'Item has no active price')
  }

  let baseUnitPrice = toMoney(0)
  let priceSource: 'OUTLET' | 'TENANT_DEFAULT' | 'OPEN_PRICE'
  const isOpenPrice = input.item.price.kind === 'OPEN_PRICE'
  if (input.item.price.kind === 'OPEN_PRICE') {
    const chosen = input.openPriceOverride
    if (chosen === undefined || !Number.isSafeInteger(chosen) || chosen <= 0) {
      throw new BillRepoError('INVALID_PRICE', 'Invalid open price amount')
    }
    baseUnitPrice = toMoney(chosen)
    priceSource = 'OPEN_PRICE'
  } else {
    baseUnitPrice = input.item.price.price
    priceSource = input.item.price.source === 'OUTLET' ? 'OUTLET' : 'TENANT_DEFAULT'
  }

  let qtyParsed: string
  let factorParsed: string
  try {
    const q = parseQty((input.qtyInput ?? '1').trim().replace(',', '.'))
    const f = parseQty(String(input.item.conversionFactor))
    qtyToBase({ qty: q, factor: f, allowFraction: input.item.allowFraction })
    qtyParsed = q
    factorParsed = f
  } catch {
    throw new BillRepoError('INVALID_QTY', 'Invalid item quantity')
  }

  const mods = [...(input.modifiers ?? [])]
  const deltaSum = computeModifierDeltaSum(mods)
  const unitPrice = toMoney(Math.max(0, baseUnitPrice + deltaSum))
  const newId = deps.newId ?? (() => defaultIdGen.newId())
  const itemId = input.itemId ?? newId()

  const res = await appendLocalEventsTx(db, { ...deps, newId }, {
    billId: input.billId,
    staffId: input.staffId,
    buildEvents: async ({ prevState, baseBill, nextBillSeq, nextDeviceSeq, env }) => {
      if (prevState.status !== 'OPEN') {
        throw new BillRepoError('BILL_NOT_FOUND', 'Bill is not open')
      }
      let maxLineNo = 0
      for (const existing of prevState.items.values()) {
        if (existing.lineNo > maxLineNo) maxLineNo = existing.lineNo
      }
      const billSeq = await nextBillSeq()
      const deviceSeq = await nextDeviceSeq()
      const displayName = input.item.variantLabel
        ? `${input.item.itemName} — ${input.item.variantLabel}`
        : input.item.itemName
      const evt: BillEventEnvelopeV2 = {
        id: env.newId(),
        bill_id: input.billId,
        bill_seq: billSeq,
        device_id: env.device.device_id,
        register_id: env.device.register_id,
        device_seq: deviceSeq,
        staff_id: input.staffId,
        event_type: 'ITEM_ADDED',
        payload: {
          item_id: itemId,
          line_no: maxLineNo + 1,
          sku_id: input.item.skuId,
          uom_id: input.item.uomId,
          sku_code: input.item.skuCode,
          item_name: displayName,
          uom_code: input.item.uomCode,
          qty: qtyParsed,
          conversion_factor: factorParsed,
          unit_price: unitPrice,
          base_unit_price: baseUnitPrice,
          price_source: priceSource,
          is_open_price: isOpenPrice,
          taxable: input.item.taxable,
          product_type: input.item.productType,
          track_stock: input.item.trackStock,
          note: input.note ? input.note.slice(0, 200) : null,
          modifiers: mods,
        },
        created_at_device: env.createdAtDevice,
        clock_offset_ms: env.offsetMs,
        occurred_at: env.occurredAt,
        business_date: env.businessDate,
        schema_version: SCHEMA_VERSION,
        app_version: env.appVersion,
      }
      return {
        events: [evt],
        baseBill,
        productIdsByItemId: new Map([[itemId, input.item.productId]]),
      }
    },
  })
  return { bill: res.bill, itemId, event: res.events[0]! }
}

export async function changeBillItemQty(
  db: SolvaDb,
  input: { billId: string; itemId: string; qtyInput: string; allowFraction?: boolean; staffId: string },
  deps: BillMutationDeps = {},
): Promise<{ bill: BillRecord; event: BillEventEnvelopeV2 }> {
  let qtyParsed: string
  try {
    const q = parseQty(input.qtyInput.trim().replace(',', '.'))
    qtyParsed = q
  } catch {
    throw new BillRepoError('INVALID_QTY', 'Invalid item quantity')
  }

  const res = await appendLocalEventsTx(db, deps, {
    billId: input.billId,
    staffId: input.staffId,
    buildEvents: async ({ prevState, baseBill, nextBillSeq, nextDeviceSeq, env }) => {
      const target = prevState.items.get(input.itemId)
      if (!target || target.status !== 'ACTIVE') {
        throw new BillRepoError('ITEM_NOT_FOUND', 'Active bill item not found')
      }
      const billSeq = await nextBillSeq()
      const deviceSeq = await nextDeviceSeq()
      const evt: BillEventEnvelopeV2 = {
        id: env.newId(),
        bill_id: input.billId,
        bill_seq: billSeq,
        device_id: env.device.device_id,
        register_id: env.device.register_id,
        device_seq: deviceSeq,
        staff_id: input.staffId,
        event_type: 'ITEM_QTY_CHANGED',
        payload: { item_id: input.itemId, qty: qtyParsed },
        created_at_device: env.createdAtDevice,
        clock_offset_ms: env.offsetMs,
        occurred_at: env.occurredAt,
        business_date: env.businessDate,
        schema_version: SCHEMA_VERSION,
        app_version: env.appVersion,
      }
      return { events: [evt], baseBill }
    },
  })
  return { bill: res.bill, event: res.events[0]! }
}

export async function voidBillItem(
  db: SolvaDb,
  input: { billId: string; itemId: string; reasonText: string; reasonCode?: string | null; staffId: string },
  deps: BillMutationDeps = {},
): Promise<{ bill: BillRecord; event: BillEventEnvelopeV2 }> {
  const cleanReason = input.reasonText.trim()
  if (!cleanReason) {
    throw new BillRepoError('VOID_REASON_REQUIRED', 'Void reason is required')
  }

  const res = await appendLocalEventsTx(db, deps, {
    billId: input.billId,
    staffId: input.staffId,
    buildEvents: async ({ prevState, baseBill, nextBillSeq, nextDeviceSeq, env }) => {
      const target = prevState.items.get(input.itemId)
      if (!target || target.status !== 'ACTIVE') {
        throw new BillRepoError('ITEM_NOT_FOUND', 'Active bill item not found')
      }
      const billSeq = await nextBillSeq()
      const deviceSeq = await nextDeviceSeq()
      const evt: BillEventEnvelopeV2 = {
        id: env.newId(),
        bill_id: input.billId,
        bill_seq: billSeq,
        device_id: env.device.device_id,
        register_id: env.device.register_id,
        device_seq: deviceSeq,
        staff_id: input.staffId,
        event_type: 'ITEM_VOIDED',
        payload: { item_id: input.itemId },
        reason_code: input.reasonCode ?? null,
        reason_text: cleanReason.slice(0, 200),
        created_at_device: env.createdAtDevice,
        clock_offset_ms: env.offsetMs,
        occurred_at: env.occurredAt,
        business_date: env.businessDate,
        schema_version: SCHEMA_VERSION,
        app_version: env.appVersion,
      }
      return { events: [evt], baseBill }
    },
  })
  return { bill: res.bill, event: res.events[0]! }
}

export async function setBillItemModifiers(
  db: SolvaDb,
  input: { billId: string; itemId: string; modifiers: readonly BillItemModifierInput[]; staffId: string },
  deps: BillMutationDeps = {},
): Promise<{ bill: BillRecord; event: BillEventEnvelopeV2 }> {
  const res = await appendLocalEventsTx(db, deps, {
    billId: input.billId,
    staffId: input.staffId,
    buildEvents: async ({ prevState, baseBill, nextBillSeq, nextDeviceSeq, env }) => {
      const target = prevState.items.get(input.itemId)
      if (!target || target.status !== 'ACTIVE') {
        throw new BillRepoError('ITEM_NOT_FOUND', 'Active bill item not found')
      }
      const oldDelta = computeModifierDeltaSum(
        target.modifiers.map((m) => ({
          modifier_id: m.modifierId,
          name: m.name,
          price_delta: m.priceDelta,
          qty: m.qty,
        })),
      )
      const baseUnitPrice = toMoney(Math.max(0, target.unitPrice - oldDelta))
      const newDelta = computeModifierDeltaSum(input.modifiers)
      const unitPrice = toMoney(Math.max(0, baseUnitPrice + newDelta))

      const billSeq = await nextBillSeq()
      const deviceSeq = await nextDeviceSeq()
      const evt: BillEventEnvelopeV2 = {
        id: env.newId(),
        bill_id: input.billId,
        bill_seq: billSeq,
        device_id: env.device.device_id,
        register_id: env.device.register_id,
        device_seq: deviceSeq,
        staff_id: input.staffId,
        event_type: 'MODIFIER_SET',
        payload: {
          item_id: input.itemId,
          modifiers: [...input.modifiers],
          unit_price: unitPrice,
          base_unit_price: baseUnitPrice,
        },
        created_at_device: env.createdAtDevice,
        clock_offset_ms: env.offsetMs,
        occurred_at: env.occurredAt,
        business_date: env.businessDate,
        schema_version: SCHEMA_VERSION,
        app_version: env.appVersion,
      }
      return { events: [evt], baseBill }
    },
  })
  return { bill: res.bill, event: res.events[0]! }
}

export async function setBillCustomer(
  db: SolvaDb,
  input: { billId: string; customerName?: string | null; customerPhone?: string | null; staffId: string },
  deps: BillMutationDeps = {},
): Promise<{ bill: BillRecord; event: BillEventEnvelopeV2 }> {
  const res = await appendLocalEventsTx(db, deps, {
    billId: input.billId,
    staffId: input.staffId,
    buildEvents: async ({ baseBill, nextBillSeq, nextDeviceSeq, env }) => {
      const billSeq = await nextBillSeq()
      const deviceSeq = await nextDeviceSeq()
      const evt: BillEventEnvelopeV2 = {
        id: env.newId(),
        bill_id: input.billId,
        bill_seq: billSeq,
        device_id: env.device.device_id,
        register_id: env.device.register_id,
        device_seq: deviceSeq,
        staff_id: input.staffId,
        event_type: 'CUSTOMER_SET',
        payload: {
          name: input.customerName ? input.customerName.trim().slice(0, 80) : null,
          phone: input.customerPhone ? input.customerPhone.trim().slice(0, 20) : null,
        },
        created_at_device: env.createdAtDevice,
        clock_offset_ms: env.offsetMs,
        occurred_at: env.occurredAt,
        business_date: env.businessDate,
        schema_version: SCHEMA_VERSION,
        app_version: env.appVersion,
      }
      return { events: [evt], baseBill }
    },
  })
  return { bill: res.bill, event: res.events[0]! }
}

export async function setBillTable(
  db: SolvaDb,
  input: { billId: string; tableId: string; staffId: string },
  deps: BillMutationDeps = {},
): Promise<{ bill: BillRecord; event: BillEventEnvelopeV2 }> {
  const res = await appendLocalEventsTx(db, deps, {
    billId: input.billId,
    staffId: input.staffId,
    buildEvents: async ({ tx, baseBill, nextBillSeq, nextDeviceSeq, env }) => {
      const table = await tx.table<FnbTableRecord, string>('fnb_table').get(input.tableId)
      if (!table || table.deleted_at || !table.is_active) {
        throw new BillRepoError('TABLE_NOT_FOUND', 'Target table not found')
      }
      const billSeq = await nextBillSeq()
      const deviceSeq = await nextDeviceSeq()
      const evt: BillEventEnvelopeV2 = {
        id: env.newId(),
        bill_id: input.billId,
        bill_seq: billSeq,
        device_id: env.device.device_id,
        register_id: env.device.register_id,
        device_seq: deviceSeq,
        staff_id: input.staffId,
        event_type: 'TABLE_SET',
        payload: { table_id: table.id },
        created_at_device: env.createdAtDevice,
        clock_offset_ms: env.offsetMs,
        occurred_at: env.occurredAt,
        business_date: env.businessDate,
        schema_version: SCHEMA_VERSION,
        app_version: env.appVersion,
      }
      return { events: [evt], baseBill }
    },
  })
  return { bill: res.bill, event: res.events[0]! }
}

export async function setBillDiscount(
  db: SolvaDb,
  input: {
    billId: string
    itemId?: string | null
    discount: { type: 'PERCENT'; pct: string } | { type: 'NOMINAL'; input: number } | null
    staffId: string
    approval?: { approverId: string; reason: string }
  },
  deps: BillMutationDeps = {},
): Promise<{ bill: BillRecord; event: BillEventEnvelopeV2 }> {
  const res = await appendLocalEventsTx(db, deps, {
    billId: input.billId,
    staffId: input.staffId,
    auditApproval: input.approval
      ? {
          action: 'discount.approve',
          approverId: input.approval.approverId,
          reasonText: input.approval.reason,
          afterData: input.discount ? { ...input.discount, item_id: input.itemId ?? null } : null,
        }
      : undefined,
    buildEvents: async ({ prevState, baseBill, nextBillSeq, nextDeviceSeq, env }) => {
      if (input.itemId) {
        const target = prevState.items.get(input.itemId)
        if (!target || target.status !== 'ACTIVE') {
          throw new BillRepoError('ITEM_NOT_FOUND', 'Active bill item not found')
        }
      }
      const billSeq = await nextBillSeq()
      const deviceSeq = await nextDeviceSeq()
      const evt: BillEventEnvelopeV2 = {
        id: env.newId(),
        bill_id: input.billId,
        bill_seq: billSeq,
        device_id: env.device.device_id,
        register_id: env.device.register_id,
        device_seq: deviceSeq,
        staff_id: input.staffId,
        event_type: 'DISCOUNT_SET',
        payload: {
          item_id: input.itemId ?? null,
          type: input.discount ? input.discount.type : null,
          pct: input.discount?.type === 'PERCENT' ? input.discount.pct : null,
          input: input.discount?.type === 'NOMINAL' ? input.discount.input : null,
          approved_by: input.discount ? (input.approval?.approverId ?? null) : null,
        },
        created_at_device: env.createdAtDevice,
        clock_offset_ms: env.offsetMs,
        occurred_at: env.occurredAt,
        business_date: env.businessDate,
        schema_version: SCHEMA_VERSION,
        app_version: env.appVersion,
      }
      return { events: [evt], baseBill }
    },
  })
  return { bill: res.bill, event: res.events[0]! }
}

export async function printPrebill(
  db: SolvaDb,
  input: { billId: string; staffId: string; receiptLocale?: 'id-ID' | 'en-US' },
  deps: BillMutationDeps = {},
): Promise<{ bill: BillRecord; event: BillEventEnvelopeV2 }> {
  const receiptSetting = await db.outlet_receipt_setting.toCollection().first()
  const locale: 'id-ID' | 'en-US' =
    input.receiptLocale ?? (receiptSetting?.receipt_locale === 'en-US' ? 'en-US' : 'id-ID')

  // First commit PREBILL_PRINTED event + projection atomically (failure to print later never rolls back the event).
  const res = await appendLocalEventsTx(db, deps, {
    billId: input.billId,
    staffId: input.staffId,
    buildEvents: async ({ baseBill, nextBillSeq, nextDeviceSeq, env }) => {
      const billSeq = await nextBillSeq()
      const deviceSeq = await nextDeviceSeq()
      const evt: BillEventEnvelopeV2 = {
        id: env.newId(),
        bill_id: input.billId,
        bill_seq: billSeq,
        device_id: env.device.device_id,
        register_id: env.device.register_id,
        device_seq: deviceSeq,
        staff_id: input.staffId,
        event_type: 'PREBILL_PRINTED',
        payload: {},
        created_at_device: env.createdAtDevice,
        clock_offset_ms: env.offsetMs,
        occurred_at: env.occurredAt,
        business_date: env.businessDate,
        schema_version: SCHEMA_VERSION,
        app_version: env.appVersion,
      }
      return { events: [evt], baseBill }
    },
  })

  // Best-effort print_job queue after event durability is committed (plan §C).
  try {
    const newId = deps.newId ?? (() => defaultIdGen.newId())
    const nowIso = res.events[0]!.occurred_at
    await db.transaction('rw', db.print_job, async (tx) => {
      await enqueuePrintJob(tx, {
        id: newId(),
        kind: 'PREBILL',
        status: 'QUEUED',
        entity_id: input.billId,
        entity_type: 'BILL',
        receipt_locale: locale,
        attempts: 0,
        last_error: null,
        created_at: nowIso,
        updated_at: nowIso,
      })
    })
  } catch {
    // Printing failure must not abort PREBILL_PRINTED state transition.
  }

  return { bill: res.bill, event: res.events[0]! }
}

export async function cancelBill(
  db: SolvaDb,
  input: { billId: string; staffId: string },
  deps: BillMutationDeps = {},
): Promise<{ bill: BillRecord; event: BillEventEnvelopeV2 }> {
  const res = await appendLocalEventsTx(db, deps, {
    billId: input.billId,
    staffId: input.staffId,
    buildEvents: async ({ prevState, baseBill, nextBillSeq, nextDeviceSeq, env }) => {
      for (const it of prevState.items.values()) {
        if (it.status === 'ACTIVE') {
          throw new BillRepoError(
            'BILL_HAS_ACTIVE_ITEMS',
            'Cannot cancel bill with active items (BR-FNB-008)',
          )
        }
      }
      const billSeq = await nextBillSeq()
      const deviceSeq = await nextDeviceSeq()
      const evt: BillEventEnvelopeV2 = {
        id: env.newId(),
        bill_id: input.billId,
        bill_seq: billSeq,
        device_id: env.device.device_id,
        register_id: env.device.register_id,
        device_seq: deviceSeq,
        staff_id: input.staffId,
        event_type: 'BILL_CANCELED',
        payload: {},
        created_at_device: env.createdAtDevice,
        clock_offset_ms: env.offsetMs,
        occurred_at: env.occurredAt,
        business_date: env.businessDate,
        schema_version: SCHEMA_VERSION,
        app_version: env.appVersion,
      }
      return { events: [evt], baseBill }
    },
  })
  if (res.bill.parent_bill_id) {
    await db.transaction('rw', db.bill, async (tx) => {
      const bt: Table<BillRecord, string> = tx.table('bill')
      const siblings = await bt.where('parent_bill_id').equals(res.bill.parent_bill_id!).toArray()
      if (!siblings.some((s) => s.status === 'OPEN')) {
        const parent = await bt.get(res.bill.parent_bill_id!)
        if (parent && parent.status === 'SPLIT') {
          await bt.update(parent.id, { status: 'CLOSED_BY_SPLIT', closed_at: res.bill.closed_at })
        }
      }
    })
  }
  return { bill: res.bill, event: res.events[0]! }
}

export async function markLocalBillHandoverPending(
  db: SolvaDb,
  input: { billId: string; targetRegisterId: string; handoverEventId: string; lastEventSeq: number; nowIso: string },
): Promise<void> {
  await db.bill.update(input.billId, {
    handover_status: 'PENDING',
    handover_target_register_id: input.targetRegisterId,
    handover_event_id: input.handoverEventId,
    handover_requested_at: input.nowIso,
    last_event_seq: input.lastEventSeq,
    last_event_at: input.nowIso,
  })
}

export async function markLocalBillHandoverCanceled(
  db: SolvaDb,
  input: { billId: string; lastEventSeq: number; nowIso: string },
): Promise<void> {
  await db.bill.update(input.billId, {
    handover_status: 'NONE',
    handover_target_register_id: null,
    handover_event_id: null,
    handover_requested_at: null,
    last_event_seq: input.lastEventSeq,
    last_event_at: input.nowIso,
  })
}

export async function nextStandaloneDeviceSeq(
  db: SolvaDb,
  registerId: string,
  updatedAt: string,
): Promise<number> {
  return db.transaction('rw', db.local_counter, (tx) =>
    nextSeq(tx, DEVICE_SEQ_KEY, { registerId, updatedAt }),
  )
}

export async function listChildBillsByParent(
  db: SolvaDb,
  parentBillId: string,
): Promise<BillRecord[]> {
  const rows = await db.bill.where('parent_bill_id').equals(parentBillId).toArray()
  return rows.sort((a, b) => (a.share_index ?? 0) - (b.share_index ?? 0) || a.bill_ref.localeCompare(b.bill_ref))
}

export function observeChildBillsByParent(
  db: SolvaDb,
  parentBillId: string,
): Observable<BillRecord[]> {
  return liveQuery(() => listChildBillsByParent(db, parentBillId))
}
