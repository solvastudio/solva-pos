import { runtimeIdGenerator as idGen } from '~/lib/runtime-id'
import { getOutletReceiptSetting } from '../../data/master.repo'
import { addPrintJob } from '../../data/print-job.repo'
import { getShiftById } from '../../data/shift.repo'
import type { SolvaDb } from '../../db/solva-db'
import type { PrintJobRecord } from '../../db/types'

/**
 * Enqueues the shift recap printout (PRD FLOW-10). The document itself is built when the job is
 * printed, from the shift and its transactions stored on this device.
 */
export async function printShiftRecap(
  db: SolvaDb,
  shiftId: string,
  nowIso: string = new Date().toISOString(),
): Promise<PrintJobRecord> {
  const shift = await getShiftById(db, shiftId)
  if (!shift) {
    throw new Error(`Shift ${shiftId} not found`)
  }
  const receiptSetting = await getOutletReceiptSetting(db, shift.outlet_id)
  const job: PrintJobRecord = {
    id: idGen.newId(),
    kind: 'SHIFT_RECAP',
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
