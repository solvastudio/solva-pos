import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { BillEventEnvelopeV1 } from '~/modules/fnb/shared'
import { exportReportCsv, getOpsReport } from '~/modules/reporting/public'
import { processPush } from '~/modules/sync/public'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { ownerClient, withClient } from './helpers/db'
import { newTestId, setupFnbTenant } from './helpers/fnb'

const META = (requestRef: string) => ({
  schemaVersion: 1,
  appVersion: 'v1.6.0',
  syncProtocol: 1,
  requestRef,
})

function billPush(cmdId: string, deviceSeq: number, billId: string, events: BillEventEnvelopeV1[]) {
  return {
    sent_at_device: events[0]!.created_at_device,
    clock_offset_ms: 0,
    commands: [
      {
        id: cmdId,
        type: 'AppendBillEvents' as const,
        schema_version: 1,
        device_seq: deviceSeq,
        depends_on: [],
        created_at_device: events[0]!.created_at_device,
        app_version: 'v1.6.0',
        payload: { bill_id: billId, events },
      },
    ],
  }
}

async function setType(tenantId: string, type: 'FNB' | 'RETAIL' | 'BOTH'): Promise<void> {
  // Direct SQL on purpose: the test exercises the push path, not the platform change rules.
  await withClient(ownerClient, async (client) => {
    await client.query('BEGIN')
    try {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
      await client.query('UPDATE tenant SET business_type = $1 WHERE id = $2', [type, tenantId])
      await client.query('COMMIT')
    } catch (err) {
      await client.query('ROLLBACK')
      throw err
    }
  })
}

const ts = '2026-11-25T10:00:00.000Z'

async function openBill(f: Awaited<ReturnType<typeof setupFnbTenant>>, billRef: string, req: string) {
  const billId = newTestId()
  const res = await processPush(
    f.waiterDev,
    billPush(newTestId(), 1, billId, [
      {
        id: newTestId(),
        bill_id: billId,
        bill_seq: 1,
        device_id: f.waiterDev.deviceId,
        register_id: f.waiterRegId,
        device_seq: 1,
        staff_id: f.appUserId,
        event_type: 'BILL_OPENED',
        payload: { table_id: f.tableA1Id, bill_ref: billRef },
        created_at_device: ts,
        clock_offset_ms: 0,
        occurred_at: ts,
        business_date: '2026-11-25',
        schema_version: 1,
        app_version: 'v1.6.0',
      },
    ]),
    META(req),
  )
  return { billId, res }
}

async function report(f: Awaited<ReturnType<typeof setupFnbTenant>>) {
  return getOpsReport(
    {
      tenantId: f.tenantId,
      appUserId: f.appUserId,
      permissions: new Set(['report.view']),
      outletIds: [f.outletA],
    },
    { outletIds: [f.outletA], from: '2026-11-24', to: '2026-11-26', groupBy: 'DAY' },
  )
}

describe('integration: F&B bills from a RETAIL tenant are accepted and flagged (TIPE_USAHA_BERUBAH)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
    resetLimitersForTests()
  })

  afterAll(async () => {
    await closePools()
  })

  it('accepts the bill and lists it once in the operations report when the tenant is RETAIL', async () => {
    const f = await setupFnbTenant('bt-flag-retail')
    await setType(f.tenantId, 'RETAIL')

    const { billId, res } = await openBill(f, 'T01-STALE', 'req-bt-retail')
    expect(res.results[0]?.outcome).toBe('ACK')

    const rpt = await report(f)
    expect(rpt.sections.fnbOnRetail).toHaveLength(1)
    expect(rpt.sections.fnbOnRetail[0]).toMatchObject({
      billId,
      billRef: 'T01-STALE',
      outletId: f.outletA,
      businessDate: '2026-11-25',
    })

    const csv = await exportReportCsv(
      {
        tenantId: f.tenantId,
        appUserId: f.appUserId,
        permissions: new Set(['report.view']),
        outletIds: [f.outletA],
      },
      'operations',
      { outletIds: [f.outletA], from: '2026-11-24', to: '2026-11-26', groupBy: 'DAY' },
    )
    expect(csv.csv).toContain('TIPE_USAHA_BERUBAH')
  })

  it('does not flag bills of a BOTH tenant', async () => {
    const f = await setupFnbTenant('bt-flag-both')

    const { res } = await openBill(f, 'T01-NORMAL', 'req-bt-both')
    expect(res.results[0]?.outcome).toBe('ACK')

    const rpt = await report(f)
    expect(rpt.sections.fnbOnRetail).toEqual([])
  })
})
