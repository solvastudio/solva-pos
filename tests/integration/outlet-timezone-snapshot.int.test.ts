import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { updateOutlet } from '~/modules/identity/public'
import { forceCloseShift } from '~/modules/shift/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { ownerClient, withClient } from './helpers/db'
import { newTestId, setupFnbTenant } from './helpers/fnb'

describe('outlet_timezone snapshot column & triggers (BR-TIM-007)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('auto-fills from outlet on raw INSERT, preserves explicit value, enforces CHECK and immutability', async () => {
    const f = await setupFnbTenant('tz-snap')

    await forceCloseShift(f.actor, {
      shiftId: f.cashierShiftId,
      countedCash: 200_000,
      reasonText: 'Closing before outlet timezone update',
    })
    await updateOutlet(f.actor, { id: f.outletA, timezone: 'Asia/Makassar' })

    const shiftAutoId = newTestId()
    const shiftExplicitId = newTestId()
    const shiftBadId = newTestId()
    const cmd3 = newTestId()

    await withTenant(f.tenantId, async (tx) => {
      const cmd1 = newTestId()
      const cmd2 = newTestId()
      await tx.execute(sql`
        INSERT INTO idempotency_command (command_id, tenant_id, device_id, register_id, outlet_id, command_type, schema_version, device_seq, payload_hash, status, result)
        VALUES
          (${cmd1}::uuid, ${f.tenantId}::uuid, ${f.cashierDev.deviceId}::uuid, ${f.cashierRegId}::uuid, ${f.outletA}::uuid, 'OpenShift', 1, 900002, repeat('a', 64), 'ACKED', '{}'::jsonb),
          (${cmd2}::uuid, ${f.tenantId}::uuid, ${f.cashierDev.deviceId}::uuid, ${f.cashierRegId}::uuid, ${f.outletA}::uuid, 'OpenShift', 1, 900003, repeat('b', 64), 'ACKED', '{}'::jsonb),
          (${cmd3}::uuid, ${f.tenantId}::uuid, ${f.cashierDev.deviceId}::uuid, ${f.cashierRegId}::uuid, ${f.outletA}::uuid, 'OpenShift', 1, 900004, repeat('c', 64), 'ACKED', '{}'::jsonb)
      `)

      // 1. Omitting outlet_timezone -> BEFORE INSERT trigger fills it from outlet.timezone.
      await tx.execute(sql`
        INSERT INTO cash_cashier (id, tenant_id, outlet_id, register_id, device_id, created_by, created_at_device, clock_offset_ms, occurred_at, business_date, command_id, schema_version, opening_cash)
        VALUES (${shiftAutoId}::uuid, ${f.tenantId}::uuid, ${f.outletA}::uuid, ${f.cashierRegId}::uuid, ${f.cashierDev.deviceId}::uuid, ${f.appUserId}::uuid, now(), 0, now(), '2026-12-12', ${cmd1}::uuid, 1, 100000)
      `)
      const autoRow = await tx.execute<{ outlet_timezone: string }>(
        sql`SELECT outlet_timezone FROM cash_cashier WHERE id = ${shiftAutoId}::uuid`,
      )
      expect(autoRow.rows[0]?.outlet_timezone).toBe('Asia/Makassar')

      // 2. Explicit outlet_timezone wins over current outlet.timezone.
      await tx.execute(sql`
        INSERT INTO cash_cashier (id, tenant_id, outlet_id, register_id, device_id, created_by, created_at_device, clock_offset_ms, occurred_at, business_date, command_id, schema_version, opening_cash, status, closed_at, counted_cash, count_submitted_at, outlet_timezone)
        VALUES (${shiftExplicitId}::uuid, ${f.tenantId}::uuid, ${f.outletA}::uuid, ${f.cashierRegId}::uuid, ${f.cashierDev.deviceId}::uuid, ${f.appUserId}::uuid, now(), 0, now(), '2026-12-12', ${cmd2}::uuid, 1, 100000, 'CLOSED', now(), 100000, now(), 'Asia/Jayapura')
      `)
      const expRow = await tx.execute<{ outlet_timezone: string }>(
        sql`SELECT outlet_timezone FROM cash_cashier WHERE id = ${shiftExplicitId}::uuid`,
      )
      expect(expRow.rows[0]?.outlet_timezone).toBe('Asia/Jayapura')
    })

    // 3. Invalid timezone violates CHECK constraint (separate tx so steps 1–2 stay committed).
    await withTenant(f.tenantId, async (tx) => {
      let checkErr: unknown
      try {
        await tx.execute(sql`
          INSERT INTO cash_cashier (id, tenant_id, outlet_id, register_id, device_id, created_by, created_at_device, clock_offset_ms, occurred_at, business_date, command_id, schema_version, opening_cash, status, closed_at, counted_cash, count_submitted_at, outlet_timezone)
          VALUES (${shiftBadId}::uuid, ${f.tenantId}::uuid, ${f.outletA}::uuid, ${f.cashierRegId}::uuid, ${f.cashierDev.deviceId}::uuid, ${f.appUserId}::uuid, now(), 0, now(), '2026-12-12', ${cmd3}::uuid, 1, 100000, 'CLOSED', now(), 100000, now(), 'UTC')
        `)
      } catch (err) {
        checkErr = err
      }
      expect(checkErr).toBeDefined()
      expect(String((checkErr as { cause?: unknown })?.cause ?? checkErr)).toMatch(/ck_cash_cashier__outlet_timezone|check constraint/i)
    })

    // 4. Updating outlet_timezone afterwards is blocked by immutability trigger.
    await expect(
      withClient(ownerClient, async (client) => {
        await client.query('BEGIN')
        try {
          await client.query("SELECT set_config('app.tenant_id', $1, true)", [f.tenantId])
          await client.query(
            `UPDATE cash_cashier SET outlet_timezone = 'Asia/Jakarta' WHERE id = $1::uuid`,
            [shiftExplicitId],
          )
          await client.query('COMMIT')
        } catch (err) {
          await client.query('ROLLBACK')
          throw err
        }
      }),
    ).rejects.toThrow(/outlet_timezone is an immutable snapshot/)
  })
})
