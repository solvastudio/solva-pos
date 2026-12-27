import { runtimeIdGenerator as idGen } from '~/lib/runtime-id'
import { getOutletReceiptSetting } from '../../data/master.repo'
import { addPrintJob } from '../../data/print-job.repo'
import { getShiftById } from '../../data/shift.repo'
import type { SolvaDb } from '../../db/solva-db'
import type { PrintJobRecord } from '../../db/types'

async function printShiftDocument(
  db: SolvaDb,
  shiftId: string,
  kind: 'SHIFT_OPENING' | 'SHIFT_RECAP',
  nowIso: string = new Date().toISOString(),
): Promise<PrintJobRecord> {
  const shift = await getShiftById(db, shiftId)
  if (!shift) {
    throw new Error(`Shift ${shiftId} not found`)
  }
  if (kind === 'SHIFT_RECAP' && shift.status === 'OPEN') {
    throw new Error('Shift is still open')
  }
  const receiptSetting = await getOutletReceiptSetting(db, shift.outlet_id)
  const job: PrintJobRecord = {
    id: idGen.newId(),
    kind,
    status: 'QUEUED',
    entity_id: shiftId,
    entity_type: 'SHIFT',
    receipt_locale: receiptSetting?.receipt_locale === 'en-US' ? 'en-US' : 'id-ID',
    attempts: 0,
    last_error: null,
    created_at: nowIso,
    updated_at: nowIso,
  }
  await addPrintJob(db, job)
  return job
}

/**
 * Enqueues the shift recap printout (PRD FLOW-10, BR-SHF-018). The document itself is built when
 * the job is printed, from the shift and its transactions stored on this device.
 */
export function printShiftRecap(
  db: SolvaDb,
  shiftId: string,
  nowIso: string = new Date().toISOString(),
): Promise<PrintJobRecord> {
  return printShiftDocument(db, shiftId, 'SHIFT_RECAP', nowIso)
}

/** Enqueues the shift opening slip printout (BR-SHF-018). */
export function printShiftOpening(
  db: SolvaDb,
  shiftId: string,
  nowIso: string = new Date().toISOString(),
): Promise<PrintJobRecord> {
  return printShiftDocument(db, shiftId, 'SHIFT_OPENING', nowIso)
}
