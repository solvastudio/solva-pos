import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  __clearDeviceAuthCacheForTests,
  __clearTenantCacheForTests,
} from '~/modules/identity/public'
import {
  __resetReportSlotsForTests,
  exportReportCsv,
  getDashboard,
  getSalesReport,
  type ReportDeps,
} from '~/modules/reporting/public'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { __resetPushLimitsForTests } from '~/server/auth/rate-limit/push-limits'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { resetEnvForTests } from '~/server/env'
import { seedV25SalesReportFixture } from '../fixtures/report-seed'
import { masterTx } from './helpers/master'

beforeEach(() => {
  resetEnvForTests()
  __clearTenantCacheForTests()
  __clearDeviceAuthCacheForTests()
  resetLimitersForTests()
  __resetPushLimitsForTests()
  __resetReportSlotsForTests()
  resetCompositionForTests()
  composeServer()
})

afterAll(async () => {
  await closePools()
})

describe('Default per-outlet 7-business-day report range', () => {
  it('computes the 7-business-day window ending on the outlet current business date', async () => {
    const fix = await seedV25SalesReportFixture()
    const deps: ReportDeps = { nowIso: () => '2026-11-17T10:00:00.000Z' }

    const rpt = await getSalesReport(fix.ownerActor, { outletIds: [fix.out1.id] }, deps)
    expect(rpt.range).toEqual({ kind: 'single', from: '2026-11-11', to: '2026-11-17' })
    expect(rpt.totals.transactionCount).toBe(3)
  })

  it('advances the window after midnight in the outlet timezone and still includes day 17 sales', async () => {
    const fix = await seedV25SalesReportFixture()
    // 20:00 UTC is 03:00 Asia/Jakarta on 2026-11-18 (with 00:00 cutoff).
    const deps: ReportDeps = { nowIso: () => '2026-11-17T20:00:00.000Z' }

    const rpt = await getSalesReport(fix.ownerActor, { outletIds: [fix.out1.id] }, deps)
    expect(rpt.range).toEqual({ kind: 'single', from: '2026-11-12', to: '2026-11-18' })
    expect(rpt.totals.transactionCount).toBe(3)
  })

  it('respects outlet day_cutoff_time when determining the outlet business date', async () => {
    const fix = await seedV25SalesReportFixture()
    await masterTx(fix.tenantId, async (c, v) => {
      await c.query(
        'UPDATE outlet SET day_cutoff_time = $1, version = $2 WHERE tenant_id = $3 AND id = $4',
        ['04:00', v, fix.tenantId, fix.out1.id],
      )
    })
    // 03:00 Asia/Jakarta < 04:00 cutoff -> business date is still 2026-11-17.
    const deps: ReportDeps = { nowIso: () => '2026-11-17T20:00:00.000Z' }

    const rpt = await getSalesReport(fix.ownerActor, { outletIds: [fix.out1.id] }, deps)
    expect(rpt.range).toEqual({ kind: 'single', from: '2026-11-11', to: '2026-11-17' })
  })

  it('evaluates each outlet against its own timezone range when outlets span time zones', async () => {
    const fix = await seedV25SalesReportFixture()
    await masterTx(fix.tenantId, async (c, v) => {
      await c.query(
        'UPDATE outlet SET timezone = $1, version = $2 WHERE tenant_id = $3 AND id = $4',
        ['Asia/Jayapura', v, fix.tenantId, fix.out2.id],
      )
    })
    // 16:30 UTC: Jakarta = 23:30 Nov 16 (range Nov 10..16), Jayapura = 01:30 Nov 17 (range Nov 11..17).
    const deps: ReportDeps = { nowIso: () => '2026-11-16T16:30:00.000Z' }

    const rpt = await getSalesReport(
      fix.ownerActor,
      { outletIds: [fix.out1.id, fix.out2.id] },
      deps,
    )
    expect(rpt.range).toEqual({
      kind: 'perOutlet',
      items: [
        { outletId: fix.out1.id, from: '2026-11-10', to: '2026-11-16' },
        { outletId: fix.out2.id, from: '2026-11-11', to: '2026-11-17' },
      ],
    })
    // Sales live on out1 with business_date 2026-11-17, which is outside out1's Nov 10..16 window.
    expect(rpt.totals.transactionCount).toBe(0)
    expect(rpt.rows).toEqual([])
  })

  it('preserves explicit from/to filtering and reports the single range', async () => {
    const fix = await seedV25SalesReportFixture()

    const rpt = await getSalesReport(fix.ownerActor, {
      outletIds: [fix.out1.id],
      from: '2026-11-17',
      to: '2026-11-17',
      groupBy: 'DAY',
    })
    expect(rpt.range).toEqual({ kind: 'single', from: '2026-11-17', to: '2026-11-17' })
    expect(rpt.totals.transactionCount).toBe(3)
  })

  it('names the CSV export using the effective default range', async () => {
    const fix = await seedV25SalesReportFixture()
    const deps: ReportDeps = { nowIso: () => '2026-11-17T10:00:00.000Z' }

    const exported = await exportReportCsv(fix.ownerActor, 'sales', { outletIds: [fix.out1.id] }, deps)
    expect(exported.filename).toBe('solva-sales-2026-11-11-2026-11-17.csv')
  })

  it('returns the effective default range on the dashboard', async () => {
    const fix = await seedV25SalesReportFixture()
    const deps: ReportDeps = { nowIso: () => '2026-11-17T10:00:00.000Z' }

    const dash = await getDashboard(fix.ownerActor, { outletIds: [fix.out1.id] }, deps)
    expect(dash.range).toEqual({ kind: 'single', from: '2026-11-11', to: '2026-11-17' })
  })
})
