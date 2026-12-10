import { afterEach, describe, expect, it } from 'vitest'
import { addPrintJob } from '../../data/print-job.repo'
import { deleteTenantDbForTests, openTenantDb } from '../../db/solva-db'
import type { PrintJobRecord } from '../../db/types'
import { retryFailedPrintJob } from './reprint'

const TENANT = '0192a000-0000-7000-8000-000000001c01'
const NOW = '2026-11-20T10:00:00.000Z'

function failedJob(
  id: string,
  kind: PrintJobRecord['kind'],
  entityType: PrintJobRecord['entity_type'],
): PrintJobRecord {
  return {
    id,
    kind,
    status: 'FAILED',
    entity_id: `source-of-${id}`,
    entity_type: entityType,
    receipt_locale: 'id-ID',
    attempts: 4,
    last_error: 'DISCONNECTED: printer off',
    created_at: NOW,
    updated_at: NOW,
  }
}

afterEach(async () => {
  await deleteTenantDbForTests(TENANT)
})

describe('retryFailedPrintJob', () => {
  it('queues pre-bill, test page and shift recap again instead of losing them', async () => {
    const db = await openTenantDb(TENANT)
    const jobs = [
      failedJob('a', 'PREBILL', 'BILL'),
      failedJob('b', 'TEST', 'DEVICE'),
      failedJob('c', 'SHIFT_RECAP', 'SHIFT'),
    ]
    for (const job of jobs) {
      await addPrintJob(db, job)
      await retryFailedPrintJob(db, job, NOW)
    }
    const rows = await db.print_job.toArray()
    expect(rows.map((r) => [r.id, r.status, r.attempts, r.last_error])).toEqual([
      ['a', 'QUEUED', 0, null],
      ['b', 'QUEUED', 0, null],
      ['c', 'QUEUED', 0, null],
    ])
  })

  it('never opens the cash drawer again', async () => {
    const db = await openTenantDb(TENANT)
    const job = failedJob('d', 'CASH_DRAWER', 'SALE')
    await addPrintJob(db, job)
    await retryFailedPrintJob(db, job, NOW)
    expect(await db.print_job.toArray()).toEqual([job])
  })

  it('keeps the failed job when the document to copy cannot be found', async () => {
    const db = await openTenantDb(TENANT)
    const receipt = failedJob('e', 'RECEIPT', 'SALE')
    const creditNoteCopy = failedJob('f', 'REPRINT', 'CREDIT_NOTE')
    await addPrintJob(db, receipt)
    await addPrintJob(db, creditNoteCopy)

    await expect(retryFailedPrintJob(db, receipt, NOW)).rejects.toThrow('Sale source-of-e not found')
    // A failed copy of a credit note must be looked up as a credit note, not as a sale.
    await expect(retryFailedPrintJob(db, creditNoteCopy, NOW)).rejects.toThrow(
      'Credit note source-of-f not found',
    )
    expect(await db.print_job.toArray()).toEqual([receipt, creditNoteCopy])
  })
})
