import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createPairingCode,
  createRegister,
  getOutletDeactivationImpact,
  getRegisterDeactivationImpact,
  updateOutlet,
  updateRegister,
} from '~/modules/identity/public'
import { getOpsReport } from '~/modules/reporting/public'
import { previewRegisterRecovery } from '~/modules/sales/public'
import { forceCloseShift } from '~/modules/shift/public'
import { processPush } from '~/modules/sync/public'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { __resetPushLimitsForTests } from '~/server/auth/rate-limit/push-limits'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { resetEnvForTests } from '~/server/env'
import { newTestId, setupFnbTenant } from './helpers/fnb'

async function pushOpenShift(
  f: Awaited<ReturnType<typeof setupFnbTenant>>,
  shiftId: string,
  deviceSeq: number,
  businessDate = '2026-11-20',
) {
  return processPush(
    f.cashierDev,
    {
      sent_at_device: `${businessDate}T10:00:00.000Z`,
      clock_offset_ms: 0,
      commands: [
        {
          id: newTestId(),
          type: 'OpenShift',
          schema_version: 2,
          device_seq: deviceSeq,
          created_at_device: `${businessDate}T10:00:00.000Z`,
          depends_on: [],
          payload: {
            shift: {
              id: shiftId,
              created_by: f.appUserId,
              created_at_device: `${businessDate}T10:00:00.000Z`,
              clock_offset_ms: 0,
              occurred_at: `${businessDate}T10:00:00.000Z`,
              business_date: businessDate,
              opening_cash: 100_000,
            },
          },
        },
      ],
    },
    { schemaVersion: 2, appVersion: 'v1.6.0', syncProtocol: 1, requestRef: `req-${newTestId()}` },
  )
}

async function readShiftFlags(tenantId: string, shiftId: string) {
  return withTenant(tenantId, async (tx) => {
    const res = await tx.execute<{
      flag_code: string
      entity_type: string
      entity_id: string
      detail: { outlet_inactive?: boolean; register_inactive?: boolean } | null
    }>(sql`
      SELECT flag_code, entity_type, entity_id, detail
      FROM data_flag
      WHERE tenant_id = ${tenantId}::uuid
        AND flag_code = 'SHIFT_NONAKTIF'
        AND entity_type = 'SHIFT'
        AND entity_id = ${shiftId}::uuid
    `)
    return res.rows
  })
}

describe('OpenShift on inactive outlet or register (BR-SHF-019)', () => {
  beforeEach(() => {
    resetEnvForTests()
    resetLimitersForTests()
    __resetPushLimitsForTests()
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('acks OpenShift and writes one SHIFT_NONAKTIF flag when the outlet is inactive', async () => {
    const f = await setupFnbTenant('shift-out-inact')
    await forceCloseShift(f.actor, {
      shiftId: f.cashierShiftId,
      countedCash: 200_000,
      reasonText: 'End shift before deactivation',
    })
    await updateOutlet(f.actor, { id: f.outletA, isActive: false })

    const newShiftId = newTestId()
    const res = await pushOpenShift(f, newShiftId, 100)
    expect(res.results[0]?.outcome).toBe('ACK')

    const flags = await readShiftFlags(f.tenantId, newShiftId)
    expect(flags).toHaveLength(1)
    expect(flags[0]).toMatchObject({
      flag_code: 'SHIFT_NONAKTIF',
      entity_type: 'SHIFT',
      entity_id: newShiftId,
      detail: { outlet_inactive: true, register_inactive: false },
    })

    const rpt = await getOpsReport(f.actor, {
      outletIds: [f.outletA],
      from: '2026-11-20',
      to: '2026-11-20',
      groupBy: 'DAY',
    })
    expect(rpt.sections.inactiveShifts).toHaveLength(1)
    expect(rpt.sections.inactiveShifts[0]?.shiftId).toBe(newShiftId)
  })

  it('flags OpenShift when only the register is inactive', async () => {
    const f = await setupFnbTenant('shift-reg-inact')
    await forceCloseShift(f.actor, {
      shiftId: f.cashierShiftId,
      countedCash: 200_000,
      reasonText: 'End shift before register deactivation',
    })
    await updateRegister(f.actor, { id: f.cashierRegId, status: 'INACTIVE' })

    const newShiftId = newTestId()
    const res = await pushOpenShift(f, newShiftId, 101)
    expect(res.results[0]?.outcome).toBe('ACK')

    const flags = await readShiftFlags(f.tenantId, newShiftId)
    expect(flags).toHaveLength(1)
    expect(flags[0]?.detail).toEqual({ outlet_inactive: false, register_inactive: true })
  })

  it('does not flag OpenShift when outlet and register are active', async () => {
    const f = await setupFnbTenant('shift-act')
    await forceCloseShift(f.actor, {
      shiftId: f.cashierShiftId,
      countedCash: 200_000,
      reasonText: 'End shift',
    })

    const newShiftId = newTestId()
    const res = await pushOpenShift(f, newShiftId, 102)
    expect(res.results[0]?.outcome).toBe('ACK')

    expect(await readShiftFlags(f.tenantId, newShiftId)).toHaveLength(0)
  })

  it('does not flag a shift that was already synced before deactivation', async () => {
    const f = await setupFnbTenant('shift-prior')
    await updateOutlet(f.actor, { id: f.outletA, isActive: false })

    expect(await readShiftFlags(f.tenantId, f.cashierShiftId)).toHaveLength(0)
  })
})

describe('inactive outlet rejects new register, pairing, and recovery (BR-TNT-006)', () => {
  beforeEach(() => {
    resetEnvForTests()
    resetLimitersForTests()
    __resetPushLimitsForTests()
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('rejects createRegister, createPairingCode, and previewRegisterRecovery on an inactive outlet', async () => {
    const f = await setupFnbTenant('inactive-guards')
    await updateOutlet(f.actor, { id: f.outletA, isActive: false })

    await expect(
      createRegister(f.actor, {
        outletId: f.outletA,
        code: 'WTR09',
        name: 'Pelayan 9',
        registerType: 'WAITER',
      }),
    ).rejects.toThrow('admin.users.register.outletInactive')

    await expect(createPairingCode(f.actor, f.cashierRegId)).rejects.toThrow(
      'admin.devices.outletInactive',
    )

    await expect(
      previewRegisterRecovery(f.actor, { registerId: f.cashierRegId }),
    ).rejects.toThrow('admin.devices.recover.unitInactive')
  })

  it('reports open shifts for outlet and register deactivation warnings', async () => {
    const f = await setupFnbTenant('deact-impact')
    const outletImpact = await getOutletDeactivationImpact(f.actor, f.outletA)
    expect(outletImpact.openShifts).toBeGreaterThanOrEqual(1)

    const registerImpact = await getRegisterDeactivationImpact(f.actor, f.cashierRegId)
    expect(registerImpact.openShifts).toBe(1)
  })
})
