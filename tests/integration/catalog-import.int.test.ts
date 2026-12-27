import { readFileSync } from 'node:fs'
import { webcrypto } from 'node:crypto'
import { resolve } from 'node:path'
import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CSV_IMPORT_MAX_DATA_ROWS } from '~/modules/catalog/shared'
import { createIdGenerator } from '~/lib/kernel'
import {
  __clearHasTransactionsPortForTests,
  __clearImportPlansForTests,
  addBarcode,
  type CatalogActor,
  commitAvailabilityImport,
  commitCatalogImport,
  commitPriceImport,
  createUom,
  openCatalogExport,
  listSkuUoms,
  previewAvailabilityImport,
  previewCatalogImport,
  previewPriceImport,
  registerHasTransactionsPort,
  withImportSyncWarning,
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
import { processPush, pullPage, startPullCycle, type SyncDeviceIdentity } from '~/modules/sync/public'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { collectCsv } from '../helpers/collect-stream'
import { ownerClient, withClient } from './helpers/db'
import { setupFnbTenant } from './helpers/fnb'
import { uniqueSlug, withTestTenant } from './helpers/tenants'

const testIdGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: testIdGen.newId(), email: 'op-cat-imp@example.test' }

async function setupImportFixture(prefix: string) {
  const slug = uniqueSlug(prefix)
  const created = await createTenant(testOp, {
    name: `Imp ${slug}`,
    slug,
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
  const owner: CatalogActor = {
    tenantId: created.tenantId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(['catalog.manage', 'catalog.import', 'catalog.export']),
    outletIds: null,
  }

  const le = await createLegalEntity(idActor, { name: 'PT Import', isPkp: false })
  const outletA = await createOutlet(idActor, {
    legalEntityId: le.id,
    code: 'OUTA',
    name: 'Outlet A',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'INCLUSIVE',
  })
  const outletB = await createOutlet(idActor, {
    legalEntityId: le.id,
    code: 'OUTB',
    name: 'Outlet B',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'INCLUSIVE',
  })

  const reg = await createRegister(idActor, {
    outletId: outletA.id,
    code: 'POS01',
    name: 'Register A',
    registerType: 'CASHIER',
    invoicePrefix: 'OUTA-POS01',
  })
  const pair = await createPairingCode(idActor, reg.id)
  const enr = await enrollDevice({ slug, code: pair.code, device_name: 'Dev-A' }, '10.10.0.1', {
    minDelayMs: 0,
  })
  const deviceA: SyncDeviceIdentity = {
    tenantId: created.tenantId,
    deviceId: enr.device_id,
    registerId: reg.id,
    outletId: outletA.id,
    registerType: 'CASHIER',
  }

  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  const dus = await createUom(owner, { code: 'dus', name: 'Dus' })

  return { tenantId: created.tenantId, owner, outletA, outletB, deviceA, pcs, dus }
}

async function getTenantVersion(tenantId: string): Promise<number> {
  return withTestTenant(tenantId, async (tx) => {
    const res = await tx.execute(
      sql`SELECT version FROM tenant_sync WHERE tenant_id = ${tenantId}::uuid`,
    )
    return Number((res.rows[0] as { version: string | number }).version)
  })
}

function build4000SkuCsv(): string {
  const lines = [
    'category,product_code,product_name,type,base_uom,sku_code,variant_label,barcode,default_price,taxable,track_stock,open_price,active',
  ]
  for (let p = 1; p <= 1000; p += 1) {
    const prodCode = `P-${String(p).padStart(4, '0')}`
    for (let v = 1; v <= 4; v += 1) {
      const skuCode = `${prodCode}-V${v}`
      const barcode = `899${String(p).padStart(4, '0')}${v}`
      lines.push(
        `Umum > Grup${(p % 5) + 1},${prodCode},Produk ${p},RETAIL,pcs,${skuCode},Var ${v},${barcode},${10000 + v * 1000},Y,Y,N,Y`,
      )
    }
  }
  return lines.join('\n')
}

describe('catalog-import integration (two-stage preview/commit, single-version, export round-trip)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
    resetLimitersForTests()
    __clearDeviceAuthCacheForTests()
    __clearTenantCacheForTests()
    __clearImportPlansForTests()
  })

  afterEach(() => {
    resetCompositionForTests()
    __clearImportPlansForTests()
  })

  afterAll(async () => {
    await closePools()
  })

  it('imports 4,000 SKUs (1,000 products x 4 variants) in 1 version < 15s, seeds availability, and streams in one pull cycle (cases 1, 2, 5, 12)', { timeout: 60_000 }, async () => {
    const fx = await setupImportFixture('cimp4k')
    const csv4k = build4000SkuCsv()

    const vBefore = await getTenantVersion(fx.tenantId)
    const preview = await previewCatalogImport(fx.owner, csv4k, 'catalog-4000.csv', 'add')
    expect(preview.valid).toBe(true)
    expect(preview.errors).toHaveLength(0)
    expect(preview.summary.product).toEqual({ create: 1000, update: 0, unchanged: 0 })
    expect(preview.summary.sku).toEqual({ create: 4000, update: 0, unchanged: 0 })
    expect(preview.summary.item_outlet_availability).toEqual({ create: 2000, update: 0, unchanged: 0 })

    const t0 = Date.now()
    const committed = await commitCatalogImport(fx.owner, preview.token!)
    const commitMs = Date.now() - t0
    const vAfter = await getTenantVersion(fx.tenantId)

    expect(commitMs).toBeLessThan(15_000)
    expect(committed.versionBumped).toBe(true)
    expect(committed.version).toBe(vBefore + 1)
    expect(vAfter).toBe(vBefore + 1)

    // Verify all imported rows share the exact single version
    await withTestTenant(fx.tenantId, async (tx) => {
      for (const table of ['product', 'sku', 'sku_uom', 'price_entry', 'item_outlet_availability']) {
        const res = await tx.execute(
          sql.raw(
            `SELECT count(DISTINCT version)::int AS dv, min(version)::bigint AS mv FROM "${table}"`,
          ),
        )
        const row = res.rows[0] as { dv: number; mv: number }
        expect(row.dv, `Expected 1 distinct version in ${table}`).toBe(1)
        expect(row.mv, `Expected committed version in ${table}`).toBe(committed.version)
      }
      const availCnt = await tx.execute(sql`SELECT count(*)::int AS c FROM item_outlet_availability`)
      expect((availCnt.rows[0] as { c: number }).c).toBe(2000)
    })

    // Case 5: re-importing identical 4,000-row CSV produces unchanged & versionBumped: false
    const previewSame = await previewCatalogImport(fx.owner, csv4k, 'catalog-4000.csv', 'update')
    expect(previewSame.valid).toBe(true)
    expect(previewSame.summary.product).toEqual({ create: 0, update: 0, unchanged: 1000 })
    expect(previewSame.summary.sku).toEqual({ create: 0, update: 0, unchanged: 4000 })
    const commitSame = await commitCatalogImport(fx.owner, previewSame.token!)
    expect(commitSame.versionBumped).toBe(false)
    expect(await getTenantVersion(fx.tenantId)).toBe(vAfter)

    // Case 12: device pulls imported rows within single cycle (upper = committed.version)
    const cycle = await startPullCycle(fx.tenantId)
    expect(cycle.upper).toBe(committed.version)
    let cursor = null
    let pulledProducts = 0
    let pulledSkus = 0
    while (true) {
      const page = await pullPage({
        tenantId: fx.tenantId,
        scope: {
          tenantId: fx.tenantId,
          outletId: fx.outletA.id,
          registerId: fx.deviceA.registerId,
          deviceId: fx.deviceA.deviceId,
        },
        cursor,
        cycleUpper: cycle.upper,
        pageSize: 500,
      })
      if (page.fullResyncRequired) throw new Error('unexpected full resync')
      pulledProducts += page.rows.filter((r) => r.entity === 'product').length
      pulledSkus += page.rows.filter((r) => r.entity === 'sku').length
      cursor = page.nextCursor
      if (!page.hasMore) break
    }
    expect(pulledProducts).toBe(1000)
    expect(pulledSkus).toBe(4000)
  })

  it('enforces all-or-nothing validation, duplicate barcodes, upserts, >5000 limit, token ownership & staleness, and round-trip formula-safe export (cases 3, 4, 6, 7, 9, 11, 12)', async () => {
    const fx = await setupImportFixture('cimpcore')

    // Case 3: all-or-nothing (1 bad row among valid fixture rows -> valid:false, zero DB changes)
    const invalidCsv = readFileSync(resolve('tests/fixtures/csv/catalog-invalid.csv'), 'utf8')
    const invalidReport = await previewCatalogImport(fx.owner, invalidCsv, 'catalog-invalid.csv', 'add')
    expect(invalidReport.valid).toBe(false)
    expect(invalidReport.token).toBeUndefined()
    expect(invalidReport.errors.some((e) => e.row === 2 && e.code === 'CATEGORY_DEPTH')).toBe(true)
    expect(invalidReport.errors.some((e) => e.row === 3 && e.code === 'UNKNOWN_UOM')).toBe(true)
    expect(invalidReport.errors.some((e) => e.row === 4 && e.code === 'PRICE_RANGE')).toBe(true)

    // Case 4a: duplicate barcode within same CSV
    const dupInFileCsv = [
      'category,product_code,product_name,base_uom,sku_code,barcode',
      'Minuman,P-A,Produk A,pcs,P-A,8999999',
      'Minuman,P-B,Produk B,pcs,P-B,8999999',
    ].join('\n')
    const dupInFileReport = await previewCatalogImport(fx.owner, dupInFileCsv, 'dup.csv', 'add')
    expect(dupInFileReport.valid).toBe(false)
    expect(dupInFileReport.errors.some((e) => e.row === 3 && e.code === 'DUPLICATE_BARCODE')).toBe(true)

    // Seed valid fixture + formula product name
    const validCsv = readFileSync(resolve('tests/fixtures/csv/catalog-valid.csv'), 'utf8')
    const p1 = await previewCatalogImport(fx.owner, validCsv, 'catalog-valid.csv', 'add')
    expect(p1.valid).toBe(true)
    await commitCatalogImport(fx.owner, p1.token!)

    // Case 4b: duplicate barcode against existing DB
    const dupDbCsv = [
      'category,product_code,product_name,base_uom,sku_code,barcode',
      'Minuman,P-C,Produk C,pcs,P-C,8991002001',
    ].join('\n')
    const dupDbReport = await previewCatalogImport(fx.owner, dupDbCsv, 'dup-db.csv', 'add')
    expect(dupDbReport.valid).toBe(false)
    expect(dupDbReport.errors[0]).toMatchObject({
      row: 2,
      column: 'barcode',
      code: 'DUPLICATE_BARCODE',
    })

    // Case 6: upsert name & price on Snack SN-200 + add formula-prefixed product name for Case 11
    const upsertCsv = [
      'category,product_code,product_name,type,base_uom,sku_code,variant_label,barcode,default_price,taxable,track_stock,open_price,active',
      'Minuman > Kopi,KP-100,Kopi Aren,MENU_FNB,pcs,KP-100-REG,Reguler,8991001001,18000,Y,Y,N,Y',
      'Minuman > Kopi,KP-100,Kopi Aren,MENU_FNB,pcs,KP-100-LRG,Large,8991001002,24000,Y,Y,N,Y',
      'Snack,SN-200,=Keripik Baru,RETAIL,pcs,SN-200,,8991002001,13500,Y,Y,N,Y',
    ].join('\n')
    const pUpsert = await previewCatalogImport(fx.owner, upsertCsv, 'upsert.csv', 'update')
    expect(pUpsert.valid).toBe(true)
    expect(pUpsert.summary.product).toEqual({ create: 0, update: 1, unchanged: 1 })
    expect(pUpsert.summary.price_entry).toEqual({ create: 0, update: 1, unchanged: 2 })
    await commitCatalogImport(fx.owner, pUpsert.token!)

    // Case 11: exportCsv prefixes `=Keripik Baru` as `'=Keripik Baru` and round-trips to unchanged
    const exported = await collectCsv(
      await openCatalogExport(fx.owner, { kind: 'catalog', filter: {}, template: false }),
    )
    expect(exported).toContain("'=Keripik Baru")
    const roundTrip = await previewCatalogImport(fx.owner, exported, 'roundtrip.csv', 'update')
    expect(roundTrip.valid).toBe(true)
    expect(roundTrip.summary.product).toEqual({ create: 0, update: 0, unchanged: 2 })
    expect(roundTrip.summary.sku).toEqual({ create: 0, update: 0, unchanged: 3 })
    const rtCommit = await commitCatalogImport(fx.owner, roundTrip.token!)
    expect(rtCommit.versionBumped).toBe(false)

    // Case 9a: other user cannot commit another user's preview token; expired token rejected
    const pTokenTest = await previewCatalogImport(
      fx.owner,
      'category,product_code,product_name,base_uom,default_price\nSnack,SN-9,New,pcs,5000',
      'tok.csv',
      'add',
    )
    const otherUser: CatalogActor = { ...fx.owner, appUserId: testIdGen.newId() }
    await expect(commitCatalogImport(otherUser, pTokenTest.token!)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    await expect(
      commitCatalogImport(fx.owner, pTokenTest.token!, {
        nowIso: () => new Date(Date.now() + 20 * 60_000).toISOString(),
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })

    // Case 9b: concurrent modification between preview and commit aborts cleanly
    const pStale = await previewCatalogImport(
      fx.owner,
      'category,product_code,product_name,base_uom,barcode\nSnack,SN-RACE,Race Prod,pcs,899555555',
      'race.csv',
      'add',
    )
    const pWinner = await previewCatalogImport(
      fx.owner,
      'category,product_code,product_name,base_uom,barcode\nSnack,SN-RACE,Race Winner,pcs,899555555',
      'winner.csv',
      'add',
    )
    await commitCatalogImport(fx.owner, pWinner.token!)
    await expect(commitCatalogImport(fx.owner, pStale.token!)).rejects.toThrow(/admin\.import\.dataChanged/)

    // Case 12b: > 50,000 rows rejected cleanly
    const tooBig = ['category,product_code,product_name,base_uom']
    for (let i = 1; i <= CSV_IMPORT_MAX_DATA_ROWS + 1; i += 1) {
      tooBig.push(`Umum,OVER-${i},Item ${i},pcs`)
    }
    await expect(previewCatalogImport(fx.owner, tooBig.join('\n'), 'big.csv', 'add')).rejects.toThrow(
      /LIMIT_EXCEEDED/,
    )

    // Also test BASE_UOM_LOCKED when base UOM changed for a transacted product
    __clearHasTransactionsPortForTests()
    registerHasTransactionsPort({
      hasTransactions: async () => true,
      hasTransactionsMany: async (ids) => new Set(ids),
    })
    const baseChangeReport = await previewCatalogImport(
      fx.owner,
      'category,product_code,product_name,base_uom,sku_code\nSnack,SN-200,=Keripik Baru,dus,SN-200',
      'uom-locked.csv',
      'update',
    )
    expect(baseChangeReport.valid).toBe(false)
    expect(baseChangeReport.errors[0]!.code).toBe('BASE_UOM_LOCKED')
  })

  it('imports 4,000 price rows in 1 version, 500 availability rows in 1 version, and blocks Manager out-of-scope outlets (cases 8, 10)', async () => {
    const fx = await setupImportFixture('cimpprice')
    const basePreview = await previewCatalogImport(fx.owner, build4000SkuCsv(), 'base4k.csv', 'add')
    await commitCatalogImport(fx.owner, basePreview.token!)

    // Case 8: Manager scoped to Outlet A cannot import default or Outlet B prices/availability
    const managerA: CatalogActor = {
      tenantId: fx.tenantId,
      appUserId: fx.owner.appUserId,
      permissions: new Set(['catalog.manage']),
      outletIds: [fx.outletA.id],
    }

    // Catalog CSV import needs catalog.import on top of catalog.manage, but no tenant-wide scope.
    await expect(previewCatalogImport(managerA, 'x', 'mgr-catalog.csv', 'add')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    const importerA: CatalogActor = {
      ...managerA,
      permissions: new Set(['catalog.manage', 'catalog.import']),
    }
    const importerOutcome = await previewCatalogImport(importerA, 'x', 'mgr-catalog.csv', 'add').then(
      () => 'ok',
      (err: { code?: string }) => err.code,
    )
    expect(importerOutcome).not.toBe('FORBIDDEN')

    const mgrBadPrice = await previewPriceImport(
      managerA,
      'sku_code,uom,default_price,Outlet B\nP-0001-V1,pcs,15000,16000',
      'mgr-price.csv',
    )
    expect(mgrBadPrice.valid).toBe(false)
    expect(mgrBadPrice.errors).toHaveLength(2)
    expect(mgrBadPrice.errors.every((e) => e.code === 'OUTLET_OUT_OF_SCOPE')).toBe(true)

    const mgrBadAvail = await previewAvailabilityImport(
      managerA,
      'sku_code,Outlet B\nP-0001-V1,UNAVAILABLE',
      'mgr-avail.csv',
    )
    expect(mgrBadAvail.valid).toBe(false)
    expect(mgrBadAvail.errors[0]!.code).toBe('OUTLET_OUT_OF_SCOPE')

    // Case 10a: 4,000 outlet A price rows = 1 version bump
    const priceLines = ['sku_code,uom,Outlet A']
    for (let p = 1; p <= 1000; p += 1) {
      for (let v = 1; v <= 4; v += 1) {
        priceLines.push(`P-${String(p).padStart(4, '0')}-V${v},pcs,${19000 + v * 500}`)
      }
    }
    const vBeforePrice = await getTenantVersion(fx.tenantId)
    const pricePreview = await previewPriceImport(managerA, priceLines.join('\n'), 'price-4000.csv')
    expect(pricePreview.valid).toBe(true)
    expect(pricePreview.summary.price_entry).toEqual({ create: 4000, update: 0, unchanged: 0 })
    const priceCommit = await commitPriceImport(managerA, pricePreview.token!)
    expect(priceCommit.version).toBe(vBeforePrice + 1)

    // Case 10b: 500 availability rows (SKU overrides at Outlet A) = 1 version bump
    const availLines = ['sku_code,Outlet A']
    for (let p = 1; p <= 500; p += 1) {
      const code = `P-${String(p).padStart(4, '0')}`
      availLines.push(`${code}-V1,UNAVAILABLE`)
    }
    const vBeforeAvail = await getTenantVersion(fx.tenantId)
    const availPreview = await previewAvailabilityImport(
      managerA,
      availLines.join('\n'),
      'avail-500.csv',
    )
    expect(availPreview.valid).toBe(true)
    const availCommit = await commitAvailabilityImport(managerA, availPreview.token!)
    expect(availCommit.version).toBe(vBeforeAvail + 1)
  })
})

describe('catalog import barcodes (BR-CAT-035)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterEach(() => {
    __clearHasTransactionsPortForTests()
    __clearImportPlansForTests()
    __clearDeviceAuthCacheForTests()
    __clearTenantCacheForTests()
    resetLimitersForTests()
  })

  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  async function listSkuUomBarcodesByProductCode(tenantId: string, prodCode: string) {
    return withTestTenant(tenantId, async (tx) => {
      const res = await tx.execute(sql`
        SELECT b.id, b.barcode, b.barcode_key, b.is_primary, b.sort_order, b.deleted_at,
               su.id AS sku_uom_id, p.code AS product_code
        FROM sku_uom_barcode b
        JOIN sku_uom su ON su.tenant_id = b.tenant_id AND su.id = b.sku_uom_id
        JOIN sku s ON s.tenant_id = su.tenant_id AND s.id = su.sku_id
        JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
        WHERE b.tenant_id = ${tenantId}::uuid AND p.code = ${prodCode}
        ORDER BY b.sort_order ASC, b.id ASC
      `)
      return res.rows as Array<{
        id: string
        barcode: string
        barcode_key: string
        is_primary: boolean
        sort_order: number
        deleted_at: string | null
        sku_uom_id: string
        product_code: string
      }>
    })
  }

  it('supports multi-barcode replace, GTIN keys, case-insensitive codes, variant lock, export & price import', async () => {
    const fx = await setupImportFixture('cimpbar')
    const header =
      'category,product_code,product_name,type,base_uom,sku_code,variant_label,barcode,default_price,taxable,track_stock,open_price,active'

    // 1. New import with 2 pipe-separated barcodes
    const r1 = await previewCatalogImport(
      fx.owner,
      [header, 'Minuman,KP-B1,Kopi Satu,RETAIL,pcs,KP-B1,,8991001000002|8991001000026,15000,Y,Y,N,Y'].join('\n'),
      'b1.csv',
      'add',
    )
    expect(r1.valid).toBe(true)
    await commitCatalogImport(fx.owner, r1.token!)
    const rowsAfter1 = await listSkuUomBarcodesByProductCode(fx.tenantId, 'KP-B1')
    expect(rowsAfter1.filter((r) => r.deleted_at === null)).toHaveLength(2)
    expect(rowsAfter1.find((r) => r.barcode === '8991001000002')?.is_primary).toBe(true)
    expect(rowsAfter1.find((r) => r.barcode === '8991001000026')?.is_primary).toBe(false)

    // 2. Replace list: 8991001000002|8991001000019 removes 8991001000026 and adds 8991001000019
    const r2 = await previewCatalogImport(
      fx.owner,
      [header, 'Minuman,KP-B1,Kopi Satu,RETAIL,pcs,KP-B1,,8991001000002|8991001000019,15000,Y,Y,N,Y'].join('\n'),
      'b2.csv',
      'update',
    )
    expect(r2.valid).toBe(true)
    expect(r2.summary.sku_uom_barcode).toEqual({
      create: 1,
      update: 0,
      unchanged: 1,
      deactivate: 1,
    })
    expect(r2.barcodeRemovals).toEqual([
      { row: 2, skuCode: 'KP-B1', barcode: '8991001000026' },
    ])
    await commitCatalogImport(fx.owner, r2.token!)
    const rowsAfter2 = await listSkuUomBarcodesByProductCode(fx.tenantId, 'KP-B1')
    const removedRow = rowsAfter2.find((r) => r.barcode === '8991001000026')
    expect(removedRow?.deleted_at).not.toBeNull()
    expect(removedRow?.is_primary).toBe(false)
    expect(rowsAfter2.find((r) => r.barcode === '8991001000019')?.deleted_at).toBeNull()

    // 3. Empty barcode column keeps existing active barcodes unchanged (EC-145)
    const r3 = await previewCatalogImport(
      fx.owner,
      [header, 'Minuman,KP-B1,Kopi Satu,RETAIL,pcs,KP-B1,,,16000,Y,Y,N,Y'].join('\n'),
      'b3.csv',
      'update',
    )
    expect(r3.valid).toBe(true)
    expect(r3.barcodeRemovals).toEqual([])
    await commitCatalogImport(fx.owner, r3.token!)
    const rowsAfter3 = await listSkuUomBarcodesByProductCode(fx.tenantId, 'KP-B1')
    expect(
      rowsAfter3
        .filter((r) => r.deleted_at === null)
        .map((r) => r.barcode)
        .sort(),
    ).toEqual(['8991001000002', '8991001000019'])

    // 4. Barcode owned by another SKU fails with DUPLICATE_BARCODE
    const r4 = await previewCatalogImport(
      fx.owner,
      [header, 'Minuman,KP-B2,Kopi Dua,RETAIL,pcs,KP-B2,,8991001000019,15000,Y,Y,N,Y'].join('\n'),
      'b4.csv',
      'add',
    )
    expect(r4.valid).toBe(false)
    expect(r4.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ column: 'barcode', code: 'DUPLICATE_BARCODE' })]),
    )

    // 5. GTIN-14 key collision between UPC-A (036000291452) and EAN-13 (0036000291452)
    const r5a = await previewCatalogImport(
      fx.owner,
      [header, 'Minuman,KP-B3,Kopi Tiga,RETAIL,pcs,KP-B3,,036000291452,15000,Y,Y,N,Y'].join('\n'),
      'b5a.csv',
      'add',
    )
    expect(r5a.valid).toBe(true)
    await commitCatalogImport(fx.owner, r5a.token!)
    const r5b = await previewCatalogImport(
      fx.owner,
      [header, 'Minuman,KP-B4,Kopi Empat,RETAIL,pcs,KP-B4,,0036000291452,15000,Y,Y,N,Y'].join('\n'),
      'b5b.csv',
      'add',
    )
    expect(r5b.valid).toBe(false)
    expect(r5b.errors.some((e) => e.code === 'DUPLICATE_BARCODE')).toBe(true)

    // 6. Case-insensitive product/SKU code matching preserves original DB spelling (BR-CAT-024)
    const r6 = await previewCatalogImport(
      fx.owner,
      [header, 'Minuman,kp-b1,Kopi Satu,RETAIL,pcs,kp-b1,,,16000,Y,Y,N,Y'].join('\n'),
      'b6.csv',
      'update',
    )
    expect(r6.valid).toBe(true)
    expect(r6.summary.product?.create).toBe(0)
    const dbProds = await listSkuUomBarcodesByProductCode(fx.tenantId, 'KP-B1')
    expect(dbProds.length).toBeGreaterThan(0)

    // 7. Changing variant mode is rejected with VARIANT_MODE_LOCKED (EC-146)
    const r7 = await previewCatalogImport(
      fx.owner,
      [header, 'Minuman,KP-B1,Kopi Satu,RETAIL,pcs,KP-B1-S,S,,16000,Y,Y,N,Y'].join('\n'),
      'b7.csv',
      'update',
    )
    expect(r7.valid).toBe(false)
    expect(r7.errors.some((e) => e.code === 'VARIANT_MODE_LOCKED')).toBe(true)

    // 8. Concurrent barcode registration between preview and commit aborts commit cleanly
    const r8 = await previewCatalogImport(
      fx.owner,
      [header, 'Minuman,KP-B5,Kopi Lima,RETAIL,pcs,KP-B5,,8991001000033,15000,Y,Y,N,Y'].join('\n'),
      'b8.csv',
      'add',
    )
    expect(r8.valid).toBe(true)
    const kpb3SkuId = await withTestTenant(fx.tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT s.id FROM sku s JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id WHERE s.tenant_id = ${fx.tenantId}::uuid AND p.code = 'KP-B3' LIMIT 1`,
      )
      return (res.rows[0] as { id: string }).id
    })
    const kpb3Uoms = await listSkuUoms(fx.owner, kpb3SkuId)
    await addBarcode(fx.owner, { skuUomId: kpb3Uoms[0]!.id, barcode: '8991001000033' })
    await expect(commitCatalogImport(fx.owner, r8.token!)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    })

    // 9. Export writes pipe-separated barcodes with primary first
    const exported = await collectCsv(
      await openCatalogExport(fx.owner, { kind: 'catalog', filter: {}, template: false }),
    )
    const kpB1Line = exported.split(/\r?\n/).find((l) => l.includes('KP-B1'))
    expect(kpB1Line).toContain('8991001000002|8991001000019')

    // 10. Price import matches SKU code case-insensitively
    const pCase = await previewPriceImport(
      fx.owner,
      ['sku_code,uom,default_price', 'kp-b1,pcs,17500'].join('\n'),
      'p-case.csv',
    )
    expect(pCase.valid).toBe(true)
    const pCommit = await commitPriceImport(fx.owner, pCase.token!)
    expect(pCommit.versionBumped).toBe(true)
  })

  it('flags duplicate sku_code on both rows and enforces update mode (BR-CAT-037)', async () => {
    const fx = await setupImportFixture('cimpupd')
    const header =
      'category,product_code,product_name,type,base_uom,sku_code,variant_label,barcode,default_price,taxable,track_stock,open_price,active'

    // Seed an existing category + variant product via default add mode.
    const seed = await previewCatalogImport(
      fx.owner,
      [
        header,
        'Minuman,KP-10,Kopi Sepuluh,MENU_FNB,pcs,KP-10-S,Small,,15000,Y,Y,N,Y',
      ].join('\n'),
      'seed.csv',
      'add',
    )
    expect(seed.valid).toBe(true)
    await commitCatalogImport(fx.owner, seed.token!)

    // Duplicate sku_code (case-insensitive) marks both row 2 and row 3.
    const dupSku = await previewCatalogImport(
      fx.owner,
      [
        header,
        'Minuman,P-DUP1,Produk 1,RETAIL,pcs,DUP-SKU,Small,,10000,Y,Y,N,Y',
        'Minuman,P-DUP2,Produk 2,RETAIL,pcs,dup-sku,Medium,,10000,Y,Y,N,Y',
      ].join('\n'),
      'dup-sku.csv',
      'add',
    )
    expect(dupSku.valid).toBe(false)
    const skuDupErrors = dupSku.errors.filter((e) => e.code === 'DUPLICATE_SKU_CODE')
    expect(skuDupErrors.map((e) => e.row).sort((a, b) => a - b)).toEqual([2, 3])

    // update + new category -> UNKNOWN_CATEGORY; category is not created.
    const newCat = await previewCatalogImport(
      fx.owner,
      [header, 'KategoriBaru,KP-10,Kopi Sepuluh,MENU_FNB,pcs,KP-10-S,Small,,15000,Y,Y,N,Y'].join('\n'),
      'new-cat.csv',
      'update',
    )
    expect(newCat.valid).toBe(false)
    expect(newCat.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ row: 2, column: 'category', code: 'UNKNOWN_CATEGORY' }),
      ]),
    )

    // update + new product in existing category -> UNKNOWN_PRODUCT.
    const newProd = await previewCatalogImport(
      fx.owner,
      [header, 'Minuman,KP-99,Baru,MENU_FNB,pcs,KP-99,,,15000,Y,Y,N,Y'].join('\n'),
      'new-prod.csv',
      'update',
    )
    expect(newProd.valid).toBe(false)
    expect(newProd.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ row: 2, column: 'product_code', code: 'UNKNOWN_PRODUCT' }),
      ]),
    )

    // update + new variant SKU on existing variant product -> UNKNOWN_SKU.
    const newSku = await previewCatalogImport(
      fx.owner,
      [header, 'Minuman,KP-10,Kopi Sepuluh,MENU_FNB,pcs,KP-10-L,Large,,18000,Y,Y,N,Y'].join('\n'),
      'new-sku.csv',
      'update',
    )
    expect(newSku.valid).toBe(false)
    expect(newSku.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ row: 2, column: 'sku_code', code: 'UNKNOWN_SKU' }),
      ]),
    )

    // update + renaming existing product succeeds cleanly.
    const validUpdate = await previewCatalogImport(
      fx.owner,
      [header, 'Minuman,KP-10,Kopi Sepuluh Baru,MENU_FNB,pcs,KP-10-S,Small,,15000,Y,Y,N,Y'].join('\n'),
      'upd-only-ok.csv',
      'update',
    )
    expect(validUpdate.valid).toBe(true)
    expect(validUpdate.summary.product).toEqual({ create: 0, update: 1, unchanged: 0 })
    const committedUpd = await commitCatalogImport(fx.owner, validUpdate.token!)
    expect(committedUpd.versionBumped).toBe(true)
    expect(committedUpd.updated.product).toBe(1)
  })

  it('attaches syncWarning with activeDeviceCount only when changes exceed 1,000 (BR-CAT-037 item 10)', async () => {
    const fx = await setupImportFixture('cimpwarn')

    const smallReport = await withImportSyncWarning(fx.tenantId, {
      valid: true,
      token: 't-small',
      warnings: [],
      errors: [],
      totalErrors: 0,
      summary: { product: { create: 1000, update: 0, unchanged: 0 } },
    })
    expect(smallReport.syncWarning).toBeUndefined()

    const largeReport = await withImportSyncWarning(fx.tenantId, {
      valid: true,
      token: 't-large',
      warnings: [],
      errors: [],
      totalErrors: 0,
      summary: { product: { create: 600, update: 401, unchanged: 5 } },
    })
    expect(largeReport.syncWarning).toEqual({
      changeCount: 1001,
      activeDeviceCount: 1,
    })
  })

  it('supports sellable column, round-trips N, enforces FNB_NOT_ALLOWED and TYPE_CHANGE_BLOCKED with commit re-check', async () => {
    const f = await setupFnbTenant('cimp-tchg')
    const legacyHeader =
      'category,product_code,product_name,type,base_uom,sku_code,variant_label,barcode,default_price,taxable,track_stock,open_price,active'
    const fullHeader = `${legacyHeader},sellable`

    // 1. Legacy CSV without sellable creates RETAIL products ING-DEF & ING-RACE with is_sellable = true
    const pNew = await previewCatalogImport(
      f.catalogActor,
      [
        legacyHeader,
        'Minuman,ING-DEF,Gula Pasir,RETAIL,pcs,ING-DEF,,,5000,Y,Y,N,Y',
        'Minuman,ING-RACE,Air Mineral,RETAIL,pcs,ING-RACE,,,4000,Y,Y,N,Y',
      ].join('\n'),
      'legacy-no-sellable.csv',
      'add',
    )
    expect(pNew.valid).toBe(true)
    await commitCatalogImport(f.catalogActor, pNew.token!)

    const ingSkus = await withTestTenant(f.tenantId, async (tx) => {
      const r = await tx.execute(
        sql`SELECT p.code, p.is_sellable, s.id AS sku_id
            FROM product p
            JOIN sku s ON s.product_id = p.id
            WHERE p.tenant_id = ${f.tenantId}::uuid AND p.code IN ('ING-DEF', 'ING-RACE')`,
      )
      return r.rows as Array<{ code: string; is_sellable: boolean; sku_id: string }>
    })
    const ingDefRow = ingSkus.find((r) => r.code === 'ING-DEF')!
    const ingRaceRow = ingSkus.find((r) => r.code === 'ING-RACE')!
    expect(ingDefRow.is_sellable).toBe(true)

    // 2. Existing product set to is_sellable = false; re-import with empty sellable cell keeps false & is unchanged; export + re-import round-trips unchanged
    const pSetOff = await previewCatalogImport(
      f.catalogActor,
      [fullHeader, 'Minuman,ING-DEF,Gula Pasir,RETAIL,pcs,ING-DEF,,,5000,Y,Y,N,Y,N'].join('\n'),
      'set-off.csv',
      'update',
    )
    expect(pSetOff.valid).toBe(true)
    await commitCatalogImport(f.catalogActor, pSetOff.token!)

    const pKeepEmpty = await previewCatalogImport(
      f.catalogActor,
      [fullHeader, 'Minuman,ING-DEF,Gula Pasir,RETAIL,pcs,ING-DEF,,,5000,Y,Y,N,Y,'].join('\n'),
      'empty-sellable.csv',
      'update',
    )
    expect(pKeepEmpty.valid).toBe(true)
    expect(pKeepEmpty.summary.product).toEqual({ create: 0, update: 0, unchanged: 1 })

    const exported = await collectCsv(
      await openCatalogExport(f.catalogActor, {
        kind: 'catalog',
        filter: { search: 'ING-DEF' },
        template: false,
      }),
    )
    expect(exported).toContain(',ING-DEF,,,5000,Y,Y,N,Y,N')
    const pRoundTrip = await previewCatalogImport(f.catalogActor, exported, 'roundtrip-sellable.csv', 'update')
    expect(pRoundTrip.errors).toEqual([])
    expect(pRoundTrip.valid).toBe(true)
    expect(pRoundTrip.summary.product).toEqual({ create: 0, update: 0, unchanged: 1 })

    // 3. Seed stock != 0 on RETAIL product (ING-DEF) -> changing RETAIL->MENU_FNB blocked with stockNotZero
    await withTestTenant(f.tenantId, (tx) =>
      tx.execute(sql`
        INSERT INTO stock_balance (outlet_id, sku_id, tenant_id, qty, inventory_value, cost_unknown)
        VALUES (${f.outletA}::uuid, ${ingDefRow.sku_id}::uuid, ${f.tenantId}::uuid, 5, 1000, false)
        ON CONFLICT (outlet_id, sku_id) DO UPDATE SET qty = 5, inventory_value = 1000, cost_unknown = false
      `),
    )
    const pStockBlock = await previewCatalogImport(
      f.catalogActor,
      [fullHeader, 'Minuman,ING-DEF,Gula Pasir,MENU_FNB,pcs,ING-DEF,,,5000,Y,Y,N,Y,Y'].join('\n'),
      'blocked-stock.csv',
      'update',
    )
    expect(pStockBlock.valid).toBe(false)
    expect(pStockBlock.errors[0]).toMatchObject({
      row: 2,
      column: 'type',
      code: 'TYPE_CHANGE_BLOCKED',
      messageKey: 'import.error.typeChange.stockNotZero',
    })

    // 4. Commit re-check: preview changing clean RETAIL (ING-RACE) -> MENU_FNB passes, then open bill holds ING-RACE before commit -> commit aborts
    const pValidChange = await previewCatalogImport(
      f.catalogActor,
      [fullHeader, 'Minuman,ING-RACE,Air Mineral,MENU_FNB,pcs,ING-RACE,,,4000,Y,Y,N,Y,Y'].join('\n'),
      'valid-change-before-bill.csv',
      'update',
    )
    expect(pValidChange.valid).toBe(true)

    const billId = testIdGen.newId()
    const ts = '2026-11-25T10:00:00.000Z'
    const pushRes = await processPush(
      f.cashierDev,
      {
        sent_at_device: ts,
        clock_offset_ms: 0,
        commands: [
          {
            id: testIdGen.newId(),
            type: 'AppendBillEvents',
            schema_version: 2,
            device_seq: 1,
            depends_on: [],
            created_at_device: ts,
            payload: {
              bill_id: billId,
              events: [
                {
                  id: testIdGen.newId(),
                  bill_id: billId,
                  bill_seq: 1,
                  device_id: f.cashierDev.deviceId,
                  register_id: f.cashierDev.registerId,
                  device_seq: 1,
                  staff_id: f.appUserId,
                  event_type: 'BILL_OPENED',
                  payload: { table_id: f.tableA1Id, bill_ref: 'M1-RACE' },
                  created_at_device: ts,
                  clock_offset_ms: 0,
                  occurred_at: ts,
                  business_date: '2026-11-25',
                  schema_version: 2,
                  app_version: 'v1.6.0',
                },
                {
                  id: testIdGen.newId(),
                  bill_id: billId,
                  bill_seq: 2,
                  device_id: f.cashierDev.deviceId,
                  register_id: f.cashierDev.registerId,
                  device_seq: 2,
                  staff_id: f.appUserId,
                  event_type: 'ITEM_ADDED',
                  payload: {
                    item_id: testIdGen.newId(),
                    line_no: 1,
                    sku_id: ingRaceRow.sku_id,
                    uom_id: f.pcsUomId,
                    sku_code: 'ING-RACE',
                    item_name: 'Air Mineral',
                    uom_code: 'pcs',
                    qty: '1',
                    conversion_factor: '1',
                    unit_price: 4000,
                    price_source: 'TENANT_DEFAULT',
                    is_open_price: false,
                    taxable: true,
                    product_type: 'RETAIL',
                    track_stock: true,
                    modifiers: [],
                  },
                  created_at_device: ts,
                  clock_offset_ms: 0,
                  occurred_at: ts,
                  business_date: '2026-11-25',
                  schema_version: 2,
                  app_version: 'v1.6.0',
                },
              ],
            },
          },
        ],
      },
      { schemaVersion: 2, appVersion: 'v1.6.0', syncProtocol: 1, requestRef: 'cimp-race' },
    )
    expect(pushRes.results[0]?.outcome).toBe('ACK')

    await expect(commitCatalogImport(f.catalogActor, pValidChange.token!)).rejects.toThrow(
      /admin\.import\.dataChanged/,
    )

    // 5. RETAIL tenant + new MENU_FNB row -> FNB_NOT_ALLOWED
    await withClient(ownerClient, async (c) => {
      await c.query('BEGIN')
      try {
        await c.query("SELECT set_config('app.tenant_id', $1, true)", [f.tenantId])
        await c.query(`UPDATE tenant SET business_type = 'RETAIL' WHERE id = $1`, [f.tenantId])
        await c.query('COMMIT')
      } catch (err) {
        await c.query('ROLLBACK')
        throw err
      }
    })
    const pFnbNotAllowed = await previewCatalogImport(
      f.catalogActor,
      [fullHeader, 'Minuman,NEW-MENU,Es Teh,MENU_FNB,pcs,NEW-MENU,,,5000,Y,N,N,Y,Y'].join('\n'),
      'fnb-not-allowed.csv',
      'add',
    )
    expect(pFnbNotAllowed.valid).toBe(false)
    expect(pFnbNotAllowed.errors[0]).toMatchObject({
      row: 2,
      column: 'type',
      code: 'FNB_NOT_ALLOWED',
    })
  })
})
