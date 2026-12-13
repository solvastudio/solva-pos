import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { assertOutletNotInOperation, assertTenantNotInOperation } from '~/modules/identity/public'
import { forceCloseShift } from '~/modules/shift/public'
import { processPush } from '~/modules/sync/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { newTestId, setupFnbTenant } from './helpers/fnb'

describe('operation-activity guard counters (BR-TEN-016, BR-TEN-017)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('detects OPEN shifts and OPEN bills per outlet and across tenant via composed port', async () => {
    const f = await setupFnbTenant('oa-guard')

    // outletB has no shifts or bills, while outletA starts with an OPEN cashierShiftId.
    await expect(
      withTenant(f.tenantId, (tx) => assertOutletNotInOperation(tx, f.tenantId, f.outletB)),
    ).resolves.toBeUndefined()

    await expect(
      withTenant(f.tenantId, (tx) => assertOutletNotInOperation(tx, f.tenantId, f.outletA)),
    ).rejects.toMatchObject({ code: 'OUTLET_IN_OPERATION' })

    await expect(
      withTenant(f.tenantId, (tx) => assertTenantNotInOperation(tx, f.tenantId)),
    ).rejects.toMatchObject({ code: 'OUTLET_IN_OPERATION' })

    // Force-close the shift so neither outlet has open operations.
    await forceCloseShift(
      f.actor,
      {
        shiftId: f.cashierShiftId,
        countedCash: 200_000,
        reasonText: 'End of test shift',
      },
    )

    await expect(
      withTenant(f.tenantId, (tx) => assertOutletNotInOperation(tx, f.tenantId, f.outletA)),
    ).resolves.toBeUndefined()
    await expect(
      withTenant(f.tenantId, (tx) => assertTenantNotInOperation(tx, f.tenantId)),
    ).resolves.toBeUndefined()

    // Open an F&B bill on outletA via AppendBillEvents.
    const billId = newTestId()
    const pushRes = await processPush(
      f.waiterDev,
      {
        sent_at_device: '2026-12-12T08:00:00.000Z',
        clock_offset_ms: 0,
        commands: [
          {
            id: newTestId(),
            type: 'AppendBillEvents',
            schema_version: 2,
            device_seq: 1,
            created_at_device: '2026-12-12T08:00:00.000Z',
            depends_on: [],
            payload: {
              bill_id: billId,
              events: [
                {
                  id: newTestId(),
                  bill_id: billId,
                  bill_seq: 1,
                  device_id: f.waiterDev.deviceId,
                  register_id: f.waiterDev.registerId,
                  device_seq: 1,
                  staff_id: f.appUserId,
                  event_type: 'BILL_OPENED',
                  payload: { table_id: f.tableA1Id, bill_ref: 'T01-1' },
                  created_at_device: '2026-12-12T08:00:00.000Z',
                  clock_offset_ms: 0,
                  occurred_at: '2026-12-12T08:00:00.000Z',
                  business_date: '2026-12-12',
                  schema_version: 2,
                },
              ],
            },
          },
        ],
      },
      { schemaVersion: 2, appVersion: 'v1.6.0', syncProtocol: 1, requestRef: `req-${newTestId()}` },
    )
    expect(pushRes.results[0]!.outcome).toBe('ACK')

    await expect(
      withTenant(f.tenantId, (tx) => assertOutletNotInOperation(tx, f.tenantId, f.outletA)),
    ).rejects.toMatchObject({ code: 'OUTLET_IN_OPERATION' })
    await expect(
      withTenant(f.tenantId, (tx) => assertOutletNotInOperation(tx, f.tenantId, f.outletB)),
    ).resolves.toBeUndefined()
    await expect(
      withTenant(f.tenantId, (tx) => assertTenantNotInOperation(tx, f.tenantId)),
    ).rejects.toMatchObject({ code: 'OUTLET_IN_OPERATION' })
  })
})
