import { liveQuery, type Observable } from 'dexie'
import {
  CloseShiftPayloadV1,
  CorrectOpeningCashPayloadV1,
  OpenShiftPayloadV1,
  SCHEMA_VERSION,
  type AppendAuditPayloadV1,
  type ClosedShiftBlock,
} from '~/lib/contracts'
import type { SolvaDb } from '../db/solva-db'
import type { OutboxCommandRow, ShiftRecord } from '../db/types'
import { isUnitInactive } from './master.repo'
import { getMeta } from './meta.repo'
import { enqueueCommand } from './outbox.repo'
import { addShiftClosedNotice, type ShiftClosedNoticeEntry } from './shift-notice.repo'

export class ShiftAlreadyOpenError extends Error {
  readonly existingShift: ShiftRecord

  constructor(existingShift: ShiftRecord) {
    super(`Register ${existingShift.register_id} already has open shift ${existingShift.id}`)
    this.name = 'ShiftAlreadyOpenError'
    this.existingShift = existingShift
  }
}

export async function getShiftById(db: SolvaDb, shiftId: string): Promise<ShiftRecord | null> {
  return (await db.shift.get(shiftId)) ?? null
}

/** Closed shifts of this register still kept on the device, newest first. */
export async function listClosedShiftsForRegister(
  db: SolvaDb,
  registerId: string,
  limit = 20,
): Promise<ShiftRecord[]> {
  const rows = await db.shift
    .where('register_id')
    .equals(registerId)
    .filter((s) => s.status !== 'OPEN')
    .toArray()
  return rows.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)).slice(0, limit)
}

/**
 * An active unit ends the restriction for good: if the unit is switched off again, this shift counts
 * as one that was already running (BR-SHF-019).
 */
export async function liftShiftRestriction(db: SolvaDb): Promise<void> {
  const device = await getMeta(db, 'device')
  if (!device || (await isUnitInactive(db, device))) return
  await db.shift
    .where('register_id')
    .equals(device.register_id)
    .filter((s) => s.status === 'OPEN' && s.restricted === true)
    .modify({ restricted: false })
}

export async function getOpenShiftForRegister(
  db: SolvaDb,
  registerId: string,
): Promise<ShiftRecord | null> {
  const row = await db.shift
    .where('register_id')
    .equals(registerId)
    .filter((s) => s.status === 'OPEN')
    .first()
  return row ?? null
}

export function observeOpenShiftForRegister(
  db: SolvaDb,
  registerId: string,
): Observable<ShiftRecord | null> {
  return liveQuery(() => getOpenShiftForRegister(db, registerId))
}

export async function insertShiftAndOpenCommand(
  db: SolvaDb,
  input: {
    shift: ShiftRecord
    commandId: string
    createdAtDevice: string
    payload: OpenShiftPayloadV1
  },
): Promise<{ shift: ShiftRecord; command: OutboxCommandRow }> {
  const validPayload = OpenShiftPayloadV1.parse(input.payload)

  return db.transaction('rw', [db.shift, db.outbox_command, db.local_counter], async (tx) => {
    const existing = await tx
      .table<ShiftRecord, string>('shift')
      .where('register_id')
      .equals(input.shift.register_id)
      .filter((s) => s.status === 'OPEN')
      .first()
    if (existing) {
      throw new ShiftAlreadyOpenError(existing)
    }

    await tx.table<ShiftRecord, string>('shift').add(input.shift)
    const command = await enqueueCommand(tx, {
      id: input.commandId,
      type: 'OpenShift',
      payload: validPayload,
      schemaVersion: 1,
      registerId: input.shift.register_id,
      dependencyKey: `shift:${input.shift.id}`,
      dependsOn: [],
      createdAtDevice: input.createdAtDevice,
    })

    return { shift: input.shift, command }
  })
}

export class ShiftCountLockedError extends Error {
  constructor(shiftId: string) {
    super(`Shift ${shiftId} is already closed/locked`)
    this.name = 'ShiftCountLockedError'
  }
}

export async function listUnackedOutboxCommandIdsForShift(
  db: SolvaDb,
  shiftId: string,
  saleIds: readonly string[],
): Promise<string[]> {
  const all = await db.outbox_command.toArray()
  const saleKeySet = new Set(saleIds.map((id) => `sale:${id}`))
  const ids: string[] = []
  for (const cmd of all) {
    if (cmd.status === 'ACKED') continue
    if (cmd.dependency_key === `shift:${shiftId}` || (cmd.dependency_key && saleKeySet.has(cmd.dependency_key))) {
      ids.push(cmd.id)
    }
  }
  return ids
}

export async function commitCloseShiftTransaction(
  db: SolvaDb,
  input: {
    shiftId: string
    registerId: string
    countedCash: number
    expectedCashDevice: number
    varianceDevice: number
    countSubmittedAt: string
    closedAt: string
    closedAtDevice: string
    closeNote: string | null
    closedBy?: string | null
    commandId: string
    payload: CloseShiftPayloadV1
    varianceAudit?: { id: string; payload: AppendAuditPayloadV1 } | null
    /** Set when someone other than the owner closes the shift (BR-SHF-011). */
    closedByOther?: {
      audit: { id: string; payload: AppendAuditPayloadV1 }
      notice: ShiftClosedNoticeEntry
    } | null
    dependsOnIds: readonly string[]
  },
): Promise<ShiftRecord> {
  const validPayload = CloseShiftPayloadV1.parse(input.payload)

  return db.transaction('rw', [db.shift, db.outbox_command, db.local_counter, db.meta], async (tx) => {
    const shiftTable = tx.table<ShiftRecord, string>('shift')
    const current = await shiftTable.get(input.shiftId)
    if (!current || current.status !== 'OPEN' || current.count_submitted_at) {
      throw new ShiftCountLockedError(input.shiftId)
    }

    const updated: ShiftRecord = {
      ...current,
      status: 'CLOSED',
      counted_cash: input.countedCash,
      count_submitted_at: input.countSubmittedAt,
      expected_cash_device: input.expectedCashDevice,
      variance_device: input.varianceDevice,
      closed_at: input.closedAt,
      closed_by: input.closedBy ?? null,
      closed_at_device: input.closedAtDevice,
      close_note: input.closeNote,
      sync_status: 'PENDING',
    }
    await shiftTable.put(updated)

    await enqueueCommand(tx, {
      id: input.commandId,
      type: 'CloseShift',
      payload: validPayload,
      schemaVersion: SCHEMA_VERSION,
      registerId: input.registerId,
      dependencyKey: `shift:${input.shiftId}`,
      dependsOn: [...input.dependsOnIds],
      createdAtDevice: input.closedAtDevice,
    })

    for (const audit of [input.varianceAudit, input.closedByOther?.audit]) {
      if (!audit) continue
      await enqueueCommand(tx, {
        id: audit.id,
        type: 'AppendAudit',
        payload: audit.payload,
        schemaVersion: SCHEMA_VERSION,
        registerId: input.registerId,
        dependencyKey: `audit:${input.shiftId}`,
        dependsOn: [input.commandId],
        createdAtDevice: input.closedAtDevice,
      })
    }
    if (input.closedByOther) {
      await addShiftClosedNotice(tx, input.closedByOther.notice)
    }

    return updated
  })
}

export async function commitOpeningCashCorrection(
  db: SolvaDb,
  input: {
    shiftId: string
    registerId: string
    openingCash: number
    commandId: string
    dependsOnIds: readonly string[]
    createdAtDevice: string
    payload: CorrectOpeningCashPayloadV1
    audit: { id: string; payload: AppendAuditPayloadV1 }
  },
): Promise<ShiftRecord> {
  const validPayload = CorrectOpeningCashPayloadV1.parse(input.payload)

  return db.transaction('rw', [db.shift, db.outbox_command, db.local_counter], async (tx) => {
    const shiftTable = tx.table<ShiftRecord, string>('shift')
    const current = await shiftTable.get(input.shiftId)
    if (!current || current.status !== 'OPEN') {
      throw new ShiftCountLockedError(input.shiftId)
    }

    const updated: ShiftRecord = {
      ...current,
      opening_cash: input.openingCash,
      sync_status: 'PENDING',
    }
    await shiftTable.put(updated)

    await enqueueCommand(tx, {
      id: input.commandId,
      type: 'CorrectOpeningCash',
      payload: validPayload,
      schemaVersion: SCHEMA_VERSION,
      registerId: input.registerId,
      dependencyKey: `shift:${input.shiftId}`,
      dependsOn: [...input.dependsOnIds],
      createdAtDevice: input.createdAtDevice,
    })
    await enqueueCommand(tx, {
      id: input.audit.id,
      type: 'AppendAudit',
      payload: input.audit.payload,
      schemaVersion: SCHEMA_VERSION,
      registerId: input.registerId,
      dependencyKey: `audit:${input.shiftId}`,
      dependsOn: [input.commandId],
      createdAtDevice: input.createdAtDevice,
    })

    return updated
  })
}

/** Applies a back-office close that this device learned about from a pull (BR-SHF-012). */
export async function applyForceClosedShift(
  db: SolvaDb,
  block: ClosedShiftBlock,
): Promise<ShiftRecord | null> {
  return db.transaction('rw', db.shift, async (tx) => {
    const shiftTable = tx.table<ShiftRecord, string>('shift')
    const current = await shiftTable.get(block.shift_id)
    if (!current || current.status !== 'OPEN') return null
    const updated: ShiftRecord = {
      ...current,
      status: 'FORCE_CLOSED',
      counted_cash: block.counted_cash,
      variance_device: block.variance,
      expected_cash_device: block.expected_cash,
      closed_at: block.closed_at,
      sync_status: 'SYNCED',
    }
    await shiftTable.put(updated)
    return updated
  })
}
