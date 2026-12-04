import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import {
  addBarcode,
  createCategory,
  createProduct,
  createUom,
  listSkuUoms,
  type CatalogActor,
} from '~/modules/catalog/public'
import {
  __clearDeviceAuthCacheForTests,
  __clearTenantCacheForTests,
  createLegalEntity,
  createOutlet,
  createPairingCode,
  createRegister,
  createTenant,
  enrollDevice,
  getTenantAuthMetadataBySlug,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
import { processPush, type SyncDeviceIdentity } from '~/modules/sync/public'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { __resetPushLimitsForTests } from '~/server/auth/rate-limit/push-limits'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { resetEnvForTests } from '~/server/env'
import { uniqueSlug, withTestTenant } from './helpers/tenants'

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: idGen.newId(), email: 'op-unk-bc@example.test' }

async function setupEnv(prefix: string) {
  const slug = uniqueSlug(prefix)
  const created = await createTenant(testOp, {
    slug,
    name: `Tenant ${prefix}`,
    ownerEmail: `owner-${slug}@example.test`,
    ownerDisplayName: 'Owner',
  })
  const meta = await getTenantAuthMetadataBySlug(slug)
  const idActor: IdentityAuthActor = {
    tenantId: created.tenantId,
    tenantSlug: slug,
    authOrgId: meta!.authOrgId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(PERMISSION_CODES),
    outletIds: null,
    roleCodes: ['OWNER'],
  }
  const le = await createLegalEntity(idActor, { name: `PT ${prefix}`, isPkp: false })
  const outlet = await createOutlet(idActor, {
    legalEntityId: le.id,
    code: 'OUT1',
    name: 'Outlet 1',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'INCLUSIVE',
  })
  const reg = await createRegister(idActor, {
    outletId: outlet.id,
    code: 'POS01',
    name: 'Register 1',
    registerType: 'CASHIER',
    invoicePrefix: 'P1',
  })
  const pairing = await createPairingCode(idActor, reg.id)
  const dev = await enrollDevice(
    { slug, code: pairing.code, device_name: 'Cashier 1' },
    '10.2.0.1',
    { minDelayMs: 0 },
  )
  const syncDevice: SyncDeviceIdentity = {
    tenantId: created.tenantId,
    deviceId: dev.device_id,
    registerId: reg.id,
    outletId: outlet.id,
    registerType: 'CASHIER',
  }
  const owner: CatalogActor = {
    tenantId: created.tenantId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(PERMISSION_CODES),
    outletIds: null,
  }
  const cat = await createCategory(owner, { name: 'Umum' })
  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  const prod = await createProduct(owner, {
    categoryId: cat.id,
    code: 'ITEM1',
    name: 'Item One',
    baseUomId: pcs.id,
  })
  const uoms = await listSkuUoms(owner, prod.skus[0]!.id)
  return {
    tenantId: created.tenantId,
    outletId: outlet.id,
    syncDevice,
    owner,
    skuUomId: uoms[0]!.id,
  }
}

async function pushReport(
  syncDevice: SyncDeviceIdentity,
  deviceSeq: number,
  entries: Array<{ barcode: string; count: number }>,
) {
  return processPush(
    syncDevice,
    {
      sent_at_device: '2026-12-03T10:00:00.000Z',
      clock_offset_ms: 0,
      commands: [
        {
          id: idGen.newId(),
          type: 'ReportUnknownBarcodes',
          schema_version: 1,
          device_seq: deviceSeq,
          depends_on: [],
          created_at_device: '2026-12-03T10:00:00.000Z',
          payload: { entries },
        },
      ],
    },
    { schemaVersion: 1, appVersion: 'v0.1.0', syncProtocol: 1, requestRef: `unk-${deviceSeq}` },
  )
}

describe('ReportUnknownBarcodes server handler & auto-resolve (BR-CAT-031)', () => {
  beforeEach(() => {
    resetEnvForTests()
    __clearTenantCacheForTests()
    __clearDeviceAuthCacheForTests()
    resetLimitersForTests()
    __resetPushLimitsForTests()
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  it('merges duplicates, accumulates scans, skips registered barcodes, auto-resolves, reopens ignored rows, and isolates RLS', async () => {
    const env = await setupEnv('unk-bc-a')
    const envB = await setupEnv('unk-bc-b')

    // 1. Insert new & merge duplicate GTIN forms
    const r1 = await pushReport(env.syncDevice, 1, [
      { barcode: '8991001000002', count: 2 },
      { barcode: '08991001000002', count: 1 },
    ])
    expect(r1.results[0]).toMatchObject({ outcome: 'ACK', result: { recorded: 1, ignored: 0 } })

    const rowAfter1 = await withTestTenant(env.tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT barcode, barcode_key, scan_count, status, first_seen_at::text, last_seen_at::text FROM unknown_barcode WHERE tenant_id = ${env.tenantId}::uuid AND outlet_id = ${env.outletId}::uuid`,
      )
      return res.rows as Array<{
        barcode: string
        barcode_key: string
        scan_count: number
        status: string
        first_seen_at: string
        last_seen_at: string
      }>
    })
    expect(rowAfter1).toHaveLength(1)
    expect(rowAfter1[0]).toMatchObject({
      barcode: '08991001000002',
      barcode_key: '08991001000002',
      scan_count: 3,
      status: 'OPEN',
    })
    expect(rowAfter1[0]!.first_seen_at).toBe(rowAfter1[0]!.last_seen_at)

    // 2. Accumulate count
    const r2 = await pushReport(env.syncDevice, 2, [{ barcode: '8991001000002', count: 4 }])
    expect(r2.results[0]!.outcome).toBe('ACK')
    const rowAfter2 = await withTestTenant(env.tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT scan_count, first_seen_at::text, last_seen_at::text FROM unknown_barcode WHERE tenant_id = ${env.tenantId}::uuid AND barcode_key = '08991001000002'`,
      )
      return res.rows[0] as { scan_count: number; first_seen_at: string; last_seen_at: string }
    })
    expect(rowAfter2.scan_count).toBe(7)
    expect(rowAfter2.first_seen_at).toBe(rowAfter1[0]!.first_seen_at)
    expect(new Date(rowAfter2.last_seen_at).getTime()).toBeGreaterThanOrEqual(
      new Date(rowAfter1[0]!.last_seen_at).getTime(),
    )

    // 3. Registered barcode is ignored
    await addBarcode(env.owner, { skuUomId: env.skuUomId, barcode: '8991001000019' })
    const r3 = await pushReport(env.syncDevice, 3, [{ barcode: '8991001000019', count: 2 }])
    expect(r3.results[0]).toMatchObject({ outcome: 'ACK', result: { recorded: 0, ignored: 1 } })

    // 4. Registering 8991001000002 auto-resolves the report
    await addBarcode(env.owner, { skuUomId: env.skuUomId, barcode: '8991001000002' })
    const resolvedRow = await withTestTenant(env.tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT status, status_changed_by FROM unknown_barcode WHERE tenant_id = ${env.tenantId}::uuid AND barcode_key = '08991001000002'`,
      )
      return res.rows[0] as { status: string; status_changed_by: string | null }
    })
    expect(resolvedRow).toEqual({ status: 'RESOLVED', status_changed_by: null })

    // 5. Reopen when an IGNORED barcode is reported again
    await pushReport(env.syncDevice, 4, [{ barcode: '8991001000026', count: 1 }])
    await withTestTenant(env.tenantId, async (tx) => {
      await tx.execute(
        sql`UPDATE unknown_barcode SET status = 'IGNORED', status_changed_at = now() WHERE tenant_id = ${env.tenantId}::uuid AND barcode_key = '08991001000026'`,
      )
    })
    await pushReport(env.syncDevice, 5, [{ barcode: '8991001000026', count: 2 }])
    const reopened = await withTestTenant(env.tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT status, status_changed_by, scan_count FROM unknown_barcode WHERE tenant_id = ${env.tenantId}::uuid AND barcode_key = '08991001000026'`,
      )
      return res.rows[0] as { status: string; status_changed_by: string | null; scan_count: number }
    })
    expect(reopened).toEqual({ status: 'OPEN', status_changed_by: null, scan_count: 3 })

    // 6. RLS isolation: tenant B sees 0 rows
    const rlsCount = await withTestTenant(envB.tenantId, async (tx) => {
      const res = await tx.execute(sql`SELECT count(*)::int AS cnt FROM unknown_barcode`)
      return (res.rows[0] as { cnt: number }).cnt
    })
    expect(rlsCount).toBe(0)
  })
})
