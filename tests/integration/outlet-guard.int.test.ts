import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  getOutletFullSettings,
  updateOutlet,
  updateOutletTaxSettings,
} from '~/modules/identity/public'
import { forceCloseShift } from '~/modules/shift/public'
import { processPush } from '~/modules/sync/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { newTestId, setupFnbTenant } from './helpers/fnb'

describe('outlet change guard (BR-TEN-016)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('blocks guarded outlet & tax changes during OPEN shift or OPEN bill, allows no-op & name edits', async () => {
    const f = await setupFnbTenant('outlet-guard')

    // outletB has no open shift or bill: changing tax settings succeeds.
    await expect(
      updateOutletTaxSettings(f.actor, {
        outletId: f.outletB,
        taxProfile: 'PB1',
        priceTaxMode: 'INCLUSIVE',
        cashRoundingUnit: 500,
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: false,
      }),
    ).resolves.toMatchObject({ version: expect.any(Number) })

    // outletA starts with an OPEN shift (f.cashierShiftId).
    const beforeA = await getOutletFullSettings(f.actor, f.outletA)

    await expect(
      updateOutletTaxSettings(f.actor, {
        outletId: f.outletA,
        taxProfile: beforeA.tax.taxProfile,
        priceTaxMode: beforeA.tax.priceTaxMode === 'EXCLUSIVE' ? 'INCLUSIVE' : 'EXCLUSIVE',
        cashRoundingUnit: beforeA.tax.cashRoundingUnit,
        serviceChargeEnabled: beforeA.tax.serviceChargeEnabled,
        serviceChargeRate: beforeA.tax.serviceChargeRate,
        serviceChargeTaxable: beforeA.tax.serviceChargeTaxable,
      }),
    ).rejects.toMatchObject({ code: 'OUTLET_IN_OPERATION' })

    // No-op save on guarded fields still succeeds while shift is OPEN.
    await expect(
      updateOutletTaxSettings(f.actor, {
        outletId: f.outletA,
        taxProfile: beforeA.tax.taxProfile,
        priceTaxMode: beforeA.tax.priceTaxMode,
        cashRoundingUnit: beforeA.tax.cashRoundingUnit,
        serviceChargeEnabled: beforeA.tax.serviceChargeEnabled,
        serviceChargeRate: beforeA.tax.serviceChargeRate,
        serviceChargeTaxable: beforeA.tax.serviceChargeTaxable,
      }),
    ).resolves.toMatchObject({ version: expect.any(Number) })

    // Timezone change is blocked while shift is OPEN, but name-only update succeeds.
    await expect(
      updateOutlet(f.actor, {
        id: f.outletA,
        timezone: 'Asia/Makassar',
      }),
    ).rejects.toMatchObject({ code: 'OUTLET_IN_OPERATION' })

    await expect(
      updateOutlet(f.actor, {
        id: f.outletA,
        name: 'Outlet A Renamed',
      }),
    ).resolves.toMatchObject({ name: 'Outlet A Renamed' })

    // Close the shift, then open an F&B bill on outletA -> still blocked by OPEN bill.
    await forceCloseShift(
      f.actor,
      {
        shiftId: f.cashierShiftId,
        countedCash: 200_000,
        reasonText: 'Closing before bill test',
      },
    )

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
      updateOutletTaxSettings(f.actor, {
        outletId: f.outletA,
        taxProfile: 'PB1',
        priceTaxMode: 'EXCLUSIVE',
        cashRoundingUnit: 100,
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: true,
      }),
    ).rejects.toMatchObject({ code: 'OUTLET_IN_OPERATION' })

    // Cancel the bill via BILL_CANCELED -> guarded changes now succeed.
    const cancelRes = await processPush(
      f.waiterDev,
      {
        sent_at_device: '2026-12-12T08:05:00.000Z',
        clock_offset_ms: 0,
        commands: [
          {
            id: newTestId(),
            type: 'AppendBillEvents',
            schema_version: 2,
            device_seq: 2,
            created_at_device: '2026-12-12T08:05:00.000Z',
            depends_on: [],
            payload: {
              bill_id: billId,
              events: [
                {
                  id: newTestId(),
                  bill_id: billId,
                  bill_seq: 2,
                  device_id: f.waiterDev.deviceId,
                  register_id: f.waiterDev.registerId,
                  device_seq: 2,
                  staff_id: f.appUserId,
                  event_type: 'BILL_CANCELED',
                  payload: {},
                  reason_code: 'OTHER',
                  reason_text: 'Test done',
                  created_at_device: '2026-12-12T08:05:00.000Z',
                  clock_offset_ms: 0,
                  occurred_at: '2026-12-12T08:05:00.000Z',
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
    expect(cancelRes.results[0]!.outcome).toBe('ACK')

    await expect(
      updateOutlet(f.actor, {
        id: f.outletA,
        timezone: 'Asia/Makassar',
      }),
    ).resolves.toMatchObject({ timezone: 'Asia/Makassar' })
  })
})
