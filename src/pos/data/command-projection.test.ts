import { afterEach, describe, expect, it } from 'vitest'
import { deleteTenantDbForTests, openTenantDb } from '../db/solva-db'
import type { OutboxCommandRow, SaleRecord, ShiftRecord } from '../db/types'
import { projectCommandAckToDocumentTx } from './command-projection'

const T1 = '0192a000-0000-7000-8000-00000000b001'
const SALE_ID = '0192a000-0000-7000-8000-00000000b010'
const SHIFT_ID = '0192a000-0000-7000-8000-00000000b020'
const REG_ID = '0192a000-0000-7000-8000-00000000b030'
const ACKED_AT = '2026-12-27T01:00:00.000Z'

afterEach(async () => {
  await deleteTenantDbForTests(T1)
})

function makeCmd(type: OutboxCommandRow['type'], payload: unknown): OutboxCommandRow {
  return {
    id: '0192a000-0000-7000-8000-00000000b099',
    type,
    payload,
    schema_version: 2,
    device_seq: 1,
    register_id: REG_ID,
    status: 'ACKED',
    dependency_key: null,
    depends_on: [],
    attempts: 1,
    next_retry_at: null,
    last_error_class: null,
    last_error_code: null,
    last_error_ref: null,
    result: null,
    created_at_device: ACKED_AT,
    app_version: '0.0.0',
  }
}

describe('pos/data/command-projection', () => {
  it('marks a local sale SYNCED when a flat VoidSale payload is ACKed', async () => {
    const db = await openTenantDb(T1)
    await db.sale.put({
      id: SALE_ID,
      register_id: REG_ID,
      sync_status: 'PENDING',
    } as SaleRecord)

    await db.transaction(
      'rw',
      db.sale,
      db.credit_note,
      db.shift,
      db.cash_movement,
      (tx) =>
        projectCommandAckToDocumentTx(tx, makeCmd('VoidSale', { sale_id: SALE_ID }), {
          ackedAtIso: ACKED_AT,
        }),
    )

    const updated = await db.sale.get(SALE_ID)
    expect(updated?.sync_status).toBe('SYNCED')
    expect(updated?.synced_at).toBe(ACKED_AT)
  })

  it('marks a local shift SYNCED when a flat CloseShift payload is ACKed', async () => {
    const db = await openTenantDb(T1)
    await db.shift.put({
      id: SHIFT_ID,
      register_id: REG_ID,
      sync_status: 'PENDING',
    } as ShiftRecord)

    await db.transaction(
      'rw',
      db.sale,
      db.credit_note,
      db.shift,
      db.cash_movement,
      (tx) =>
        projectCommandAckToDocumentTx(tx, makeCmd('CloseShift', { shift_id: SHIFT_ID }), {
          ackedAtIso: ACKED_AT,
        }),
    )

    const updated = await db.shift.get(SHIFT_ID)
    expect(updated?.sync_status).toBe('SYNCED')
  })
})
