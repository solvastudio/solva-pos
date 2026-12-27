import Dexie, { type Table } from 'dexie'
import { MAX_DEVICE_LOG_ROWS } from './device-log.repo'
import { getMeta, setMeta } from './meta.repo'
import { listUnfinishedCommands } from './outbox.repo'
import { isFullResyncStageResumable } from './pull-stage.repo'
import type { SolvaDb } from '../db/solva-db'
import type { OutboxCommandRow } from '../db/types'

function isSyncedStatus(syncStatus: unknown): boolean {
  return syncStatus === 'SYNCED' || syncStatus === 'ACKED'
}

export interface RetentionChunkSummary {
  readonly salesDeleted: number
  readonly creditNotesDeleted: number
  readonly cashMovementsDeleted: number
  readonly shiftsDeleted: number
  readonly billsDeleted: number
  readonly outboxRowsDeleted: number
  readonly outboxPayloadsStripped: number
  readonly printJobsDeleted: number
  readonly deviceLogsTrimmed: number
  readonly pullStageDeleted: number
  readonly cartDraftsDeleted: number
}

/**
 * Deletes one chunk (`<= chunkSize`) of expired SYNCED records and their children atomically,
 * strips aged ACKED outbox payloads, and cleans disposable logs/stages/drafts.
 */
export async function executeRetentionChunk(
  db: SolvaDb,
  opts: {
    cutoffDate: string
    outboxCutoffIso: string
    printCutoffIso: string
    chunkSize: number
    /** Trusted "now" in epoch ms; decides whether a persisted full-resync cycle is still resumable. */
    nowMs: number
  },
): Promise<RetentionChunkSummary> {
  const { cutoffDate, outboxCutoffIso, printCutoffIso, chunkSize, nowMs } = opts

  let salesDeleted = 0
  let creditNotesDeleted = 0
  let cashMovementsDeleted = 0
  let shiftsDeleted = 0
  let billsDeleted = 0
  let outboxRowsDeleted = 0
  let outboxPayloadsStripped = 0
  let printJobsDeleted = 0
  let deviceLogsTrimmed = 0
  let pullStageDeleted = 0
  let cartDraftsDeleted = 0

  const eligibleSales = await db.sale
    .where('[sync_status+business_date]')
    .between(['SYNCED', Dexie.minKey], ['SYNCED', cutoffDate], true, false)
    .limit(chunkSize)
    .toArray()

  if (eligibleSales.length > 0) {
    const saleIds = eligibleSales.map((s) => s.id)
    await db.transaction(
      'rw',
      [db.sale, db.sale_line, db.sale_line_modifier, db.sale_payment],
      async () => {
        const lineIds = await db.sale_line.where('sale_id').anyOf(saleIds).primaryKeys()
        await db.sale_line.where('sale_id').anyOf(saleIds).delete()
        await db.sale_payment.where('sale_id').anyOf(saleIds).delete()
        if (lineIds.length > 0) {
          await db.sale_line_modifier.where('sale_line_id').anyOf(lineIds).delete()
        }
        await db.sale.bulkDelete(saleIds)
      },
    )
    salesDeleted = saleIds.length
  }

  const eligibleCns = await db.credit_note
    .where('[sync_status+business_date]')
    .between(['SYNCED', Dexie.minKey], ['SYNCED', cutoffDate], true, false)
    .limit(chunkSize)
    .toArray()

  if (eligibleCns.length > 0) {
    const cnIds = eligibleCns.map((c) => c.id)
    await db.transaction(
      'rw',
      [db.credit_note, db.credit_note_line, db.credit_note_refund],
      async () => {
        await db.credit_note_line.where('credit_note_id').anyOf(cnIds).delete()
        await db.credit_note_refund.where('credit_note_id').anyOf(cnIds).delete()
        await db.credit_note.bulkDelete(cnIds)
      },
    )
    creditNotesDeleted = cnIds.length
  }

  const eligibleCashIds = await db.cash_movement
    .filter((row) => isSyncedStatus(row.sync_status) && row.business_date < cutoffDate)
    .limit(chunkSize)
    .primaryKeys()

  if (eligibleCashIds.length > 0) {
    await db.cash_movement.bulkDelete(eligibleCashIds)
    cashMovementsDeleted = eligibleCashIds.length
  }

  const eligibleShifts = await db.shift
    .where('[sync_status+business_date]')
    .between(['SYNCED', Dexie.minKey], ['SYNCED', cutoffDate], true, false)
    .filter((s) => s.status !== 'OPEN')
    .limit(chunkSize)
    .primaryKeys()

  if (eligibleShifts.length > 0) {
    await db.shift.bulkDelete(eligibleShifts)
    shiftsDeleted = eligibleShifts.length
  }

  // A bill has no ACK of its own (a split or merge travels in another bill's command), so bills are
  // only pruned while no bill command is waiting.
  if (!(await listUnfinishedCommands(db)).some((cmd) => cmd.type === 'AppendBillEvents')) {
    // An open child of an equal split still shows the items of its parent.
    const openBills = await db.bill.where('status').equals('OPEN').toArray()
    const parentsInUse = new Set(openBills.map((bill) => bill.parent_bill_id))
    const billIds = await db.bill
      .filter((bill) => bill.status !== 'OPEN' && bill.business_date < cutoffDate && !parentsInUse.has(bill.id))
      .limit(chunkSize)
      .primaryKeys()

    if (billIds.length > 0) {
      await db.transaction('rw', [db.bill, db.bill_item, db.bill_item_modifier, db.bill_event], async () => {
        const itemIds = await db.bill_item.where('bill_id').anyOf(billIds).primaryKeys()
        if (itemIds.length > 0) {
          await db.bill_item_modifier.where('bill_item_id').anyOf(itemIds).delete()
        }
        await db.bill_item.where('bill_id').anyOf(billIds).delete()
        await db.bill_event.where('bill_id').anyOf(billIds).delete()
        await db.bill.bulkDelete(billIds)
      })
      billsDeleted = billIds.length
    }
  }

  // The summary of a sent command lives as long as its document.
  const oldOutboxIds = await db.outbox_command
    .where('[status+device_seq]')
    .between(['ACKED', Dexie.minKey], ['ACKED', Dexie.maxKey])
    .filter((row) => (row.acked_at ?? row.created_at_device) < cutoffDate)
    .limit(chunkSize)
    .primaryKeys()

  if (oldOutboxIds.length > 0) {
    await db.outbox_command.bulkDelete(oldOutboxIds)
    outboxRowsDeleted = oldOutboxIds.length
  }

  const ackedOutbox = await db.outbox_command
    .where('[status+device_seq]')
    .between(['ACKED', Dexie.minKey], ['ACKED', Dexie.maxKey])
    .filter((row) => {
      if (row.payload === null || row.payload === undefined) return false
      const refIso = row.acked_at ?? row.created_at_device
      return refIso < outboxCutoffIso
    })
    .limit(chunkSize)
    .toArray()

  if (ackedOutbox.length > 0) {
    await db.transaction('rw', db.outbox_command, async () => {
      await db.outbox_command
        .where('id')
        .anyOf(ackedOutbox.map((row) => row.id))
        .modify({ payload: null })
    })
    outboxPayloadsStripped = ackedOutbox.length
  }

  const oldPrintJobIds = await db.print_job
    .where('[status+created_at]')
    .between(['DONE', Dexie.minKey], ['DONE', printCutoffIso], true, false)
    .limit(chunkSize)
    .primaryKeys()

  if (oldPrintJobIds.length > 0) {
    await db.print_job.bulkDelete(oldPrintJobIds)
    printJobsDeleted = oldPrintJobIds.length
  }

  const logCount = await db.device_log.count()
  if (logCount > MAX_DEVICE_LOG_ROWS) {
    const excess = Math.min(chunkSize, logCount - MAX_DEVICE_LOG_ROWS)
    const oldestLogIds = await db.device_log.orderBy(':id').limit(excess).primaryKeys()
    if (oldestLogIds.length > 0) {
      await db.device_log.bulkDelete(oldestLogIds)
      deviceLogsTrimmed = oldestLogIds.length
    }
  }

  const stageMeta = await getMeta(db, 'stage')
  const resyncStage = await getMeta(db, 'full_resync_stage')
  const resyncResumable = resyncStage !== null && isFullResyncStageResumable(resyncStage, nowMs)
  if (resyncStage !== null && !resyncResumable) {
    // The snapshot token of this cycle has expired, so its staged rows can never be resumed.
    await setMeta(db, 'full_resync_stage', null)
  }
  const activeCycleIds = new Set<string>()
  if (stageMeta) activeCycleIds.add(stageMeta.cycle_id)
  if (resyncStage !== null && resyncResumable) activeCycleIds.add(resyncStage.cycle_id)
  const stalePullIds = await db.pull_stage
    .filter((row) => !activeCycleIds.has(row.cycle_id))
    .limit(chunkSize)
    .primaryKeys()

  if (stalePullIds.length > 0) {
    await db.pull_stage.bulkDelete(stalePullIds)
    pullStageDeleted = stalePullIds.length
  }

  const usedDraftIds = await db.cart_draft
    .where('status')
    .equals('USED')
    .limit(chunkSize)
    .primaryKeys()

  if (usedDraftIds.length > 0) {
    await db.cart_draft.bulkDelete(usedDraftIds)
    cartDraftsDeleted = usedDraftIds.length
  }

  return {
    salesDeleted,
    creditNotesDeleted,
    cashMovementsDeleted,
    shiftsDeleted,
    billsDeleted,
    outboxRowsDeleted,
    outboxPayloadsStripped,
    printJobsDeleted,
    deviceLogsTrimmed,
    pullStageDeleted,
    cartDraftsDeleted,
  }
}

export interface DynamicRawPendingSnapshot {
  readonly rows: OutboxCommandRow[]
  readonly deviceId: string
  readonly registerId: string
  readonly offsetMs: number
}

/**
 * Dynamic-mode Dexie recovery reader (ARCH §3.2): opens IndexedDB without schema
 * declarations so pending outbox entries can be read even if schema upgrade fails.
 */
export async function readPendingOutboxDynamic(
  dbName: string,
): Promise<DynamicRawPendingSnapshot | null> {
  const rawDb = new Dexie(dbName)
  try {
    await rawDb.open()
    const tableNames = rawDb.tables.map((t) => t.name)
    if (!tableNames.includes('outbox_command')) {
      return null
    }
    const outboxTable = rawDb.table('outbox_command') as Table<OutboxCommandRow, string>
    const allRows = await outboxTable.toArray()
    let deviceId = 'recovery-device'
    let registerId = 'unknown-register'
    let offsetMs = 0
    if (tableNames.includes('meta')) {
      const metaRows = (await rawDb.table('meta').toArray()) as Array<{
        key: string
        value: Record<string, unknown>
      }>
      const dev = metaRows.find((m) => m.key === 'device')?.value
      const clk = metaRows.find((m) => m.key === 'clock')?.value
      if (dev && typeof dev.device_id === 'string') deviceId = dev.device_id
      if (dev && typeof dev.register_id === 'string') registerId = dev.register_id
      if (clk && typeof clk.offset_ms === 'number') offsetMs = clk.offset_ms
    }

    return {
      rows: allRows.filter((row) => row.status !== 'ACKED' && row.status !== 'DISMISSED'),
      deviceId,
      registerId,
      offsetMs,
    }
  } catch {
    return null
  } finally {
    rawDb.close()
  }
}
