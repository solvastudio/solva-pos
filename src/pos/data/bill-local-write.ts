import { type Table, type Transaction } from 'dexie'
import { APP_VERSION } from '~/lib/app-version'
import {
  AppendAuditPayloadV1,
  SCHEMA_VERSION,
  type AppendBillEventsPayloadV2,
} from '~/lib/contracts'
import { businessDate, type OutletTimezone } from '~/lib/kernel'
import { runtimeIdGenerator as defaultIdGen } from '~/lib/runtime-id'
import {
  applyBillEvent,
  emptyBill,
  isAwaitingPayment,
  type BillEventEnvelopeV2,
  type BillProjectionItem,
  type BillProjectionState,
} from '~/modules/fnb/shared'
import type { SolvaDb } from '../db/solva-db'
import type {
  BillEventRecord,
  BillItemModifierRecord,
  BillItemRecord,
  BillRecord,
  MetaValueMap,
  OutboxCommandRow,
  OutletRecord,
  PrintJobRecord,
} from '../db/types'
import { billSeqCounterKey, DEVICE_SEQ_KEY, nextSeq } from './counter.repo'
import { canEditBill } from '../domain/bill-guards'
import { enqueueCommand } from './outbox.repo'
import { enqueuePrintJob } from './print-job.repo'
import { trustedNowMs } from '../session/device-state'
import { kickActiveSync } from '../sync'
import { BillRepoError } from './bill-errors'
import { groupBy } from '~/lib/group-by'

export function toProjectionItem(
  it: BillItemRecord,
  mods: readonly BillItemModifierRecord[],
): BillProjectionItem {
  return {
    id: it.id,
    lineNo: it.line_no,
    skuId: it.sku_id,
    uomId: it.uom_id,
    skuCode: it.sku_code,
    itemName: it.item_name,
    uomCode: it.uom_code,
    qty: it.qty,
    conversionFactor: it.conversion_factor,
    unitPrice: it.unit_price,
    priceSource: it.price_source,
    isOpenPrice: it.is_open_price,
    taxable: it.taxable,
    productType: it.product_type ?? null,
    trackStock: it.track_stock ?? null,
    discountType: it.discount_type,
    discountPct: it.discount_pct,
    discountInput: it.discount_input,
    discountApprovedBy: it.discount_approved_by,
    note: it.note,
    status: it.status,
    voidReasonCode: it.void_reason_code ?? null,
    voidReasonText: it.void_reason_text ?? null,
    createdEventId: it.created_event_id,
    modifiers: mods.map((m) => ({
      modifierId: m.modifier_id,
      name: m.name,
      priceDelta: m.price_delta,
      qty: m.qty,
    })),
  }
}

export function toProjectionStateFromLocal(
  b: BillRecord,
  items: readonly BillItemRecord[],
  modsByItem: ReadonlyMap<string, readonly BillItemModifierRecord[]>,
): BillProjectionState {
  const map = new Map<string, BillProjectionItem>()
  for (const it of items) map.set(it.id, toProjectionItem(it, modsByItem.get(it.id) ?? []))
  return {
    billId: b.id,
    status: b.status,
    tableId: b.table_id,
    billRef: b.bill_ref,
    leaseDeviceId: b.lease_device_id,
    leaseRegisterId: b.lease_register_id,
    handoverStatus: b.handover_status,
    handoverTargetRegisterId: b.handover_target_register_id,
    handoverEventId: b.handover_event_id,
    handoverRequestedAt: b.handover_requested_at,
    prebillSeq: b.prebill_seq,
    prebillPrintedAt: b.prebill_printed_at,
    lastContentSeq: b.last_content_seq,
    splitMode: b.split_mode,
    billDiscountType: b.bill_discount_type,
    billDiscountPct: b.bill_discount_pct,
    billDiscountInput: b.bill_discount_input,
    billDiscountApprovedBy: b.bill_discount_approved_by,
    customerName: b.customer_name,
    customerPhone: b.customer_phone,
    lastEventSeq: b.last_event_seq,
    lastEventAt: b.last_event_at,
    closedAt: b.closed_at,
    items: map,
    appliedEventIds: new Set(),
  }
}

export async function applyProjectionInTx(
  tx: Transaction,
  params: {
    baseBill: Partial<BillRecord>
    prevState: BillProjectionState
    nextState: BillProjectionState
    productIdsByItemId?: ReadonlyMap<string, string | null>
  },
): Promise<BillRecord> {
  const { prevState, nextState } = params
  const billTable: Table<BillRecord, string> = tx.table('bill')
  const itemTable: Table<BillItemRecord, string> = tx.table('bill_item')
  const modTable: Table<BillItemModifierRecord, string> = tx.table('bill_item_modifier')

  const record: BillRecord = {
    id: nextState.billId,
    tenant_id: params.baseBill.tenant_id!,
    outlet_id: params.baseBill.outlet_id!,
    register_id: params.baseBill.register_id!,
    device_id: params.baseBill.device_id!,
    table_id: nextState.tableId!,
    bill_ref: nextState.billRef!,
    status: nextState.status === 'UNOPENED' ? 'OPEN' : nextState.status,
    lease_device_id: nextState.leaseDeviceId!,
    lease_register_id: nextState.leaseRegisterId!,
    handover_status: nextState.handoverStatus,
    handover_target_register_id: nextState.handoverTargetRegisterId,
    handover_event_id: nextState.handoverEventId,
    handover_requested_at: nextState.handoverRequestedAt,
    prebill_seq: nextState.prebillSeq,
    prebill_printed_at: nextState.prebillPrintedAt,
    last_content_seq: nextState.lastContentSeq,
    is_awaiting_payment: isAwaitingPayment(nextState),
    split_mode: nextState.splitMode,
    parent_bill_id: params.baseBill.parent_bill_id ?? null,
    share_index: params.baseBill.share_index ?? null,
    share_count: params.baseBill.share_count ?? null,
    bill_discount_type: nextState.billDiscountType,
    bill_discount_pct: nextState.billDiscountPct,
    bill_discount_input: nextState.billDiscountInput,
    bill_discount_approved_by: nextState.billDiscountApprovedBy,
    customer_name: nextState.customerName,
    customer_phone: nextState.customerPhone,
    last_event_seq: nextState.lastEventSeq,
    last_event_at: nextState.lastEventAt,
    created_by: params.baseBill.created_by!,
    created_at_device: params.baseBill.created_at_device!,
    occurred_at: params.baseBill.occurred_at!,
    business_date: params.baseBill.business_date!,
    ...(params.baseBill.outlet_timezone ? { outlet_timezone: params.baseBill.outlet_timezone } : {}),
    closed_at: nextState.closedAt,
    sync_status: 'PENDING',
  }

  await billTable.put(record)

  for (const [itemId, nextItem] of nextState.items.entries()) {
    const prevItem = prevState.items.get(itemId)
    if (!prevItem) {
      await itemTable.put({
        id: nextItem.id,
        bill_id: nextState.billId,
        line_no: nextItem.lineNo,
        product_id: params.productIdsByItemId?.get(itemId) ?? null,
        sku_id: nextItem.skuId,
        uom_id: nextItem.uomId,
        sku_code: nextItem.skuCode,
        item_name: nextItem.itemName,
        uom_code: nextItem.uomCode,
        qty: nextItem.qty,
        conversion_factor: nextItem.conversionFactor,
        unit_price: nextItem.unitPrice,
        price_source: nextItem.priceSource,
        is_open_price: nextItem.isOpenPrice,
        taxable: nextItem.taxable,
        product_type: nextItem.productType,
        track_stock: nextItem.trackStock,
        discount_type: nextItem.discountType,
        discount_pct: nextItem.discountPct,
        discount_input: nextItem.discountInput,
        discount_approved_by: nextItem.discountApprovedBy,
        note: nextItem.note,
        status: nextItem.status,
        void_reason_code: nextItem.voidReasonCode,
        void_reason_text: nextItem.voidReasonText,
        created_event_id: nextItem.createdEventId,
      })
      if (nextItem.modifiers.length > 0) {
        await modTable.bulkPut(
          nextItem.modifiers.map((m) => ({
            id: `${nextItem.id}:${m.modifierId}`,
            bill_item_id: nextItem.id,
            modifier_id: m.modifierId,
            name: m.name,
            price_delta: m.priceDelta,
            qty: m.qty,
          })),
        )
      }
    } else if (prevItem !== nextItem) {
      await itemTable.update(itemId, {
        qty: nextItem.qty,
        unit_price: nextItem.unitPrice,
        discount_type: nextItem.discountType,
        discount_pct: nextItem.discountPct,
        discount_input: nextItem.discountInput,
        discount_approved_by: nextItem.discountApprovedBy,
        status: nextItem.status,
        void_reason_code: nextItem.voidReasonCode,
        void_reason_text: nextItem.voidReasonText,
      })
      if (prevItem.modifiers !== nextItem.modifiers) {
        await modTable.where('bill_item_id').equals(itemId).delete()
        if (nextItem.modifiers.length > 0) {
          await modTable.bulkPut(
            nextItem.modifiers.map((m) => ({
              id: `${nextItem.id}:${m.modifierId}`,
              bill_item_id: nextItem.id,
              modifier_id: m.modifierId,
              name: m.name,
              price_delta: m.priceDelta,
              qty: m.qty,
            })),
          )
        }
      }
    }
  }

  return record
}

export interface BillMutationDeps {
  readonly nowMs?: () => number
  readonly newId?: () => string
  readonly beforeCommitHookForTest?: () => Promise<void> | void
}

export async function readEnvForBillAction(db: SolvaDb, deps: BillMutationDeps) {
  const [device, clock] = await Promise.all([db.meta.get('device'), db.meta.get('clock')])
  const devMeta = device?.value as MetaValueMap['device'] | undefined
  if (!devMeta) throw new BillRepoError('DEVICE_NOT_PAIRED', 'Device is not paired')
  const outlet = (await db.outlet.get(devMeta.outlet_id)) as OutletRecord | undefined
  if (!outlet || outlet.deleted_at) throw new BillRepoError('OUTLET_NOT_FOUND', 'Outlet missing')

  const clockVal = clock?.value as MetaValueMap['clock'] | undefined
  const nowMs = (deps.nowMs ?? Date.now)()
  const offsetMs = clockVal?.offset_ms ?? 0
  const maxSeenMs = clockVal ? Date.parse(clockVal.max_seen_time) || 0 : 0
  const correctedMs = trustedNowMs({ nowMs, clockOffsetMs: offsetMs, maxSeenMs })

  const createdAtDevice = new Date(nowMs).toISOString()
  const occurredAt = new Date(correctedMs).toISOString()
  const bDate = businessDate(
    occurredAt,
    outlet.timezone as OutletTimezone,
    outlet.day_cutoff_time.slice(0, 5),
  )

  const cleanAppVer = APP_VERSION.slice(0, 30)
  const appVersion = /^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/.test(cleanAppVer)
    ? cleanAppVer
    : null

  return {
    device: devMeta,
    outlet,
    offsetMs,
    createdAtDevice,
    occurredAt,
    businessDate: bDate,
    appVersion,
    newId: deps.newId ?? (() => defaultIdGen.newId()),
  }
}

type BillEnv = Awaited<ReturnType<typeof readEnvForBillAction>>

/** Envelope fields that come from the device environment, the same for every local bill event. */
type EnvelopeEnvKey =
  | 'device_id'
  | 'register_id'
  | 'created_at_device'
  | 'clock_offset_ms'
  | 'occurred_at'
  | 'business_date'
  | 'schema_version'
  | 'app_version'
type BillEventBody<E = BillEventEnvelopeV2> = E extends BillEventEnvelopeV2
  ? Omit<E, EnvelopeEnvKey | 'id'> & { id?: string }
  : never

export function billEvent(env: BillEnv, body: BillEventBody): BillEventEnvelopeV2 {
  return {
    ...body,
    id: body.id ?? env.newId(),
    device_id: env.device.device_id,
    register_id: env.device.register_id,
    created_at_device: env.createdAtDevice,
    clock_offset_ms: env.offsetMs,
    occurred_at: env.occurredAt,
    business_date: env.businessDate,
    schema_version: SCHEMA_VERSION,
    app_version: env.appVersion,
  }
}

export async function appendLocalEventsTx(
  db: SolvaDb,
  deps: BillMutationDeps,
  params: {
    billId: string
    staffId: string
    auditApproval?: {
      action: string
      approverId: string
      reasonCode?: string | null
      reasonText?: string | null
      beforeData?: Record<string, unknown> | null
      afterData?: Record<string, unknown> | null
    }
    prebillPrintJob?: Omit<PrintJobRecord, 'id' | 'entity_id' | 'entity_type'> | null
    buildEvents: (ctx: {
      tx: Transaction
      prevState: BillProjectionState
      baseBill: Partial<BillRecord>
      nextBillSeq: () => Promise<number>
      nextDeviceSeq: () => Promise<number>
      env: Awaited<ReturnType<typeof readEnvForBillAction>>
    }) => Promise<{
      events: BillEventEnvelopeV2[]
      baseBill: Partial<BillRecord>
      productIdsByItemId?: Map<string, string | null>
    }>
  },
): Promise<{ bill: BillRecord; events: BillEventEnvelopeV2[] }> {
  const env = await readEnvForBillAction(db, deps)

  const stores = [
    db.bill,
    db.bill_item,
    db.bill_item_modifier,
    db.bill_event,
    db.outbox_command,
    db.local_counter,
    db.fnb_table,
    ...(params.prebillPrintJob ? [db.print_job] : []),
  ]

  const result = await db.transaction('rw', stores, async (tx) => {
    const billTable: Table<BillRecord, string> = tx.table('bill')
    const itemTable: Table<BillItemRecord, string> = tx.table('bill_item')
    const modTable: Table<BillItemModifierRecord, string> = tx.table('bill_item_modifier')
    const eventTable: Table<BillEventRecord, string> = tx.table('bill_event')

    const existing = await billTable.get(params.billId)
    let prevState: BillProjectionState
    let baseBill: Partial<BillRecord>

    if (existing) {
      const check = canEditBill(existing, env.device.device_id)
      if (!check.ok) {
        if (check.reason === 'CLOSED') throw new BillRepoError('BILL_CLOSED', 'Bill is closed')
        if (check.reason === 'READ_ONLY_PENDING') {
          throw new BillRepoError('READ_ONLY_PENDING', 'Bill handover is pending')
        }
        throw new BillRepoError('READ_ONLY_OTHER', 'Bill is held by another device')
      }
      const existingItems = await itemTable.where('bill_id').equals(params.billId).toArray()
      const itemIds = existingItems.map((i) => i.id)
      const mods =
        itemIds.length > 0 ? await modTable.where('bill_item_id').anyOf(itemIds).toArray() : []
      const modsByItem = groupBy(mods, (m) => m.bill_item_id)
      prevState = toProjectionStateFromLocal(existing, existingItems, modsByItem)
      baseBill = existing
    } else {
      prevState = emptyBill(params.billId)
      baseBill = {
        tenant_id: env.device.tenant_id,
        outlet_id: env.device.outlet_id,
        register_id: env.device.register_id,
        device_id: env.device.device_id,
        created_by: params.staffId,
        created_at_device: env.createdAtDevice,
        occurred_at: env.occurredAt,
        business_date: env.businessDate,
        outlet_timezone: env.outlet.timezone,
      }
    }

    const built = await params.buildEvents({
      tx,
      prevState,
      baseBill,
      nextBillSeq: () =>
        nextSeq(tx, billSeqCounterKey(params.billId), {
          registerId: env.device.register_id,
          docType: 'BILL_SEQ',
          updatedAt: env.createdAtDevice,
        }),
      nextDeviceSeq: () =>
        nextSeq(tx, DEVICE_SEQ_KEY, {
          registerId: env.device.register_id,
          updatedAt: env.createdAtDevice,
        }),
      env,
    })

    let nextState = prevState
    for (const evt of built.events) {
      nextState = applyBillEvent(nextState, evt)
    }

    for (const evt of built.events) {
      await eventTable.add({
        id: evt.id,
        bill_id: evt.bill_id,
        bill_seq: evt.bill_seq,
        device_id: evt.device_id,
        register_id: evt.register_id,
        device_seq: evt.device_seq,
        staff_id: evt.staff_id,
        event_type: evt.event_type,
        payload: evt.payload,
        reason_code: evt.reason_code ?? null,
        reason_text: evt.reason_text ?? null,
        created_at_device: evt.created_at_device,
        clock_offset_ms: evt.clock_offset_ms,
        occurred_at: evt.occurred_at,
        business_date: evt.business_date,
        schema_version: evt.schema_version,
        app_version: evt.app_version ?? null,
      })
    }

    const updatedBill = await applyProjectionInTx(tx, {
      baseBill: built.baseBill,
      prevState,
      nextState,
      productIdsByItemId: built.productIdsByItemId,
    })

    const cmdId = env.newId()
    const payload: AppendBillEventsPayloadV2 = {
      bill_id: params.billId,
      events: built.events,
    }
    let dependsOn: string[] | undefined
    if (built.baseBill.parent_bill_id) {
      const parentPending = await tx
        .table<OutboxCommandRow, string>('outbox_command')
        .where('dependency_key')
        .equals(`bill:${built.baseBill.parent_bill_id}`)
        .toArray()
      const latestParent = parentPending
        .filter((c) => c.status !== 'ACKED' && c.status !== 'DISMISSED')
        .sort((a, b) => b.device_seq - a.device_seq)[0]
      if (latestParent) dependsOn = [latestParent.id]
    }
    await enqueueCommand(tx, {
      id: cmdId,
      type: 'AppendBillEvents',
      payload,
      schemaVersion: SCHEMA_VERSION,
      registerId: env.device.register_id,
      dependencyKey: `bill:${params.billId}`,
      ...(dependsOn ? { dependsOn } : {}),
      createdAtDevice: env.createdAtDevice,
    })

    if (params.auditApproval) {
      const auditId = env.newId()
      const auditPayload = AppendAuditPayloadV1.parse({
        entry: {
          id: auditId,
          action: params.auditApproval.action,
          entity_type: 'bill',
          entity_id: params.billId,
          before_data: params.auditApproval.beforeData ?? null,
          after_data: params.auditApproval.afterData ?? null,
          reason_code: params.auditApproval.reasonCode ?? null,
          reason_text: params.auditApproval.reasonText ?? null,
          actor_user_id: params.staffId,
          approver_user_id: params.auditApproval.approverId,
          occurred_at_device: env.createdAtDevice,
          occurred_at: env.occurredAt,
          business_date: env.businessDate,
          related_command_id: cmdId,
        },
      })
      await enqueueCommand(tx, {
        id: auditId,
        type: 'AppendAudit',
        payload: auditPayload,
        schemaVersion: SCHEMA_VERSION,
        registerId: env.device.register_id,
        dependencyKey: `audit:${params.billId}`,
        dependsOn: [cmdId],
        createdAtDevice: env.createdAtDevice,
      })
    }

    if (params.prebillPrintJob) {
      await enqueuePrintJob(tx, {
        id: env.newId(),
        entity_id: params.billId,
        entity_type: 'BILL',
        ...params.prebillPrintJob,
      })
    }

    if (deps.beforeCommitHookForTest) {
      await deps.beforeCommitHookForTest()
    }

    return { bill: updatedBill, events: built.events }
  })

  kickActiveSync('manual')
  return result
}
