import { describe, expect, it } from 'vitest'
import type { TenantTx } from '~/server/db'
import { upsertStaffPinRows, type StaffPinUpsertInput } from './pin.repo'

function makeInput(i: number): StaffPinUpsertInput {
  return {
    id: `id-${i}`,
    tenantId: 'tenant-1',
    userId: `user-${i}`,
    deviceId: 'device-1',
    deviceSalt: Buffer.alloc(16),
    pinHash: Buffer.alloc(32),
    kdfAlgo: 'PBKDF2_SHA256',
    kdfParams: { iterations: 1 } as StaffPinUpsertInput['kdfParams'],
    kdfSalt: Buffer.alloc(16),
    pinEpoch: 1,
    nowIso: '2026-11-20T00:00:00.000Z',
  }
}

/** Fake transaction that records the row count of every `insert(...).values(...)` statement. */
function makeRecordingTx() {
  const batchSizes: number[] = []
  const tx = {
    insert: () => ({
      values: (rows: unknown[]) => {
        batchSizes.push(rows.length)
        return { onConflictDoUpdate: async () => undefined }
      },
    }),
  }
  return { tx: tx as unknown as TenantTx, batchSizes }
}

const writer = { version: 7, actorUserId: 'actor-1' } as Parameters<typeof upsertStaffPinRows>[1]

describe('identity/pin.repo upsertStaffPinRows', () => {
  it('sends no statement for an empty list', async () => {
    const { tx, batchSizes } = makeRecordingTx()
    await upsertStaffPinRows(tx, writer, [])
    expect(batchSizes).toEqual([])
  })

  it('keeps 200 rows in one statement and splits 201 rows into 200 + 1', async () => {
    const exact = makeRecordingTx()
    await upsertStaffPinRows(exact.tx, writer, Array.from({ length: 200 }, (_, i) => makeInput(i)))
    expect(exact.batchSizes).toEqual([200])

    const over = makeRecordingTx()
    await upsertStaffPinRows(over.tx, writer, Array.from({ length: 201 }, (_, i) => makeInput(i)))
    expect(over.batchSizes).toEqual([200, 1])
  })
})
