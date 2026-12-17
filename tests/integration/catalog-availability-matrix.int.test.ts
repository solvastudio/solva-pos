import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import { listAudit, type AuditActorContext } from '~/modules/audit/public'
import {
  __clearHasTransactionsPortForTests,
  __clearImportPlansForTests,
  commitAvailabilityImport,
  commitCatalogImport,
  createCategory,
  createUom,
  openCatalogExport,
  previewAvailabilityImport,
  previewCatalogImport,
  setProductAvailability,
  setSkuOverride,
  type CatalogActor,
} from '~/modules/catalog/public'
import {
  __clearDeviceAuthCacheForTests,
  __clearTenantCacheForTests,
  createLegalEntity,
  createOutlet,
  createTenant,
  getTenantAuthMetadataBySlug,
  updateOutlet,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { collectCsv } from '../helpers/collect-stream'
import { uniqueSlug, withTestTenant } from './helpers/tenants'

const testIdGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: testIdGen.newId(), email: 'op-avail-mat@example.test' }

async function setupAvailMatrixFixture(prefix: string) {
  const slug = uniqueSlug(prefix)
  const created = await createTenant(testOp, {
    name: `AvailMat ${slug}`,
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
    permissions: new Set(PERMISSION_CODES),
    outletIds: null,
  }
  const auditActor: AuditActorContext = {
    tenantId: created.tenantId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(PERMISSION_CODES),
    outletIds: null,
  }

  const le = await createLegalEntity(idActor, { name: 'PT AvailMat', isPkp: false })
  const kuta = await createOutlet(idActor, {
    legalEntityId: le.id,
    code: 'OUT01',
    name: 'Kuta',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'INCLUSIVE',
  })
  const ubud = await createOutlet(idActor, {
    legalEntityId: le.id,
    code: 'OUT02',
    name: 'Ubud',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'INCLUSIVE',
  })
  const lama = await createOutlet(idActor, {
    legalEntityId: le.id,
    code: 'OUT03',
    name: 'Lama',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'INCLUSIVE',
  })
  await updateOutlet(idActor, { id: lama.id, isActive: false })

  await createCategory(owner, { name: 'Umum' })
  await createUom(owner, { code: 'pcs', name: 'Pieces' })

  const seedCsv = [
    'category,product_code,product_name,type,base_uom,sku_code,variant_label,barcode,default_price,taxable,track_stock,open_price,active',
    'Umum,KOPI,Kopi Aren,RETAIL,pcs,KOPI,,,,Y,Y,N,Y',
    'Umum,KAOS,Kaos Polos,RETAIL,pcs,KAOS-S,S,,,Y,Y,N,Y',
    'Umum,KAOS,Kaos Polos,RETAIL,pcs,KAOS-M,M,,,Y,Y,N,Y',
    'Umum,DEAD,Item Nonaktif,RETAIL,pcs,DEAD,,,,Y,Y,N,N',
  ].join('\n')
  const seedPrev = await previewCatalogImport(owner, seedCsv, 'seed.csv', 'add')
  expect(seedPrev.valid).toBe(true)
  await commitCatalogImport(owner, seedPrev.token!)

  const ids = await withTestTenant(created.tenantId, async (tx) => {
    const prodRes = await tx.execute(sql`SELECT id, code FROM product WHERE tenant_id = ${created.tenantId}::uuid`)
    const skuRes = await tx.execute(sql`SELECT id, sku_code FROM sku WHERE tenant_id = ${created.tenantId}::uuid`)
    return {
      prods: Object.fromEntries((prodRes.rows as Array<{ id: string; code: string }>).map((r) => [r.code, r.id])),
      skus: Object.fromEntries((skuRes.rows as Array<{ id: string; sku_code: string }>).map((r) => [r.sku_code, r.id])),
    }
  })

  await setProductAvailability(owner, { outletId: kuta.id, productId: ids.prods.KAOS!, status: 'AVAILABLE' })
  await setSkuOverride(owner, {
    outletId: kuta.id,
    productId: ids.prods.KAOS!,
    skuId: ids.skus['KAOS-M']!,
    status: 'UNAVAILABLE',
  })

  return { tenantId: created.tenantId, owner, auditActor, kuta, ubud, lama, ids }
}

beforeEach(() => {
  resetCompositionForTests()
  composeServer()
  resetLimitersForTests()
  __clearDeviceAuthCacheForTests()
  __clearTenantCacheForTests()
  __clearHasTransactionsPortForTests()
  __clearImportPlansForTests()
})

afterEach(() => {
  __clearHasTransactionsPortForTests()
  __clearImportPlansForTests()
})

afterAll(async () => {
  await closePools()
})

describe('Availability Matrix CSV export/import (BR-CAT-040)', () => {
  it('1-2. exports effective matrix status and round-trips without version bump', async () => {
    const fx = await setupAvailMatrixFixture('am-rt')

    const csv = await collectCsv(
      await openCatalogExport(fx.owner, { kind: 'availability', filter: {}, template: false }),
    )
    const lines = csv.trim().split('\n')
    expect(lines[0]).toBe('sku_code,product_name,variant_label,Kuta,Ubud')
    expect(lines[0]).not.toContain('Lama')
    expect(csv).toContain('KOPI,Kopi Aren,,AVAILABLE,AVAILABLE')
    expect(csv).toContain('KAOS-S,Kaos Polos,S,AVAILABLE,AVAILABLE')
    expect(csv).toContain('KAOS-M,Kaos Polos,M,UNAVAILABLE,AVAILABLE')
    expect(csv).toContain('DEAD,Item Nonaktif,,UNAVAILABLE,UNAVAILABLE')

    const preview = await previewAvailabilityImport(fx.owner, csv, 'availability.csv')
    expect(preview.valid).toBe(true)
    expect(preview.summary.item_outlet_availability).toMatchObject({
      create: 0,
      update: 0,
      unchanged: 8,
    })

    const committed = await commitAvailabilityImport(fx.owner, preview.token!)
    expect(committed.versionBumped).toBe(false)
    expect(committed.version).toBeNull()
  })

  it('3 & 8. applies BR-CAT-040 Kaos-S override + Kaos-M tombstone without mutating parent, with paired IMPORT audit', async () => {
    const fx = await setupAvailMatrixFixture('am-var')
    const csv = [
      'sku_code,product_name,variant_label,Kuta',
      'KAOS-S,Kaos Polos,S,UNAVAILABLE',
      'KAOS-M,Kaos Polos,M,AVAILABLE',
    ].join('\n')

    const preview = await previewAvailabilityImport(fx.owner, csv, 'availability.csv')
    expect(preview.valid).toBe(true)
    expect(preview.summary.item_outlet_availability).toMatchObject({
      create: 1,
      update: 0,
      unchanged: 0,
      deactivate: 1,
    })

    const committed = await commitAvailabilityImport(fx.owner, preview.token!)
    expect(committed.versionBumped).toBe(true)

    const dbRows = await withTestTenant(fx.tenantId, async (tx) => {
      const res = await tx.execute(sql`
        SELECT product_id, sku_id, status, deleted_at
        FROM item_outlet_availability
        WHERE tenant_id = ${fx.tenantId}::uuid AND product_id = ${fx.ids.prods.KAOS}::uuid AND outlet_id = ${fx.kuta.id}::uuid
      `)
      return res.rows as Array<{
        product_id: string
        sku_id: string | null
        status: string
        deleted_at: string | null
      }>
    })
    const parentRow = dbRows.find((r) => r.sku_id === null && r.deleted_at === null)
    const kaosSOverride = dbRows.find((r) => r.sku_id === fx.ids.skus['KAOS-S'] && r.deleted_at === null)
    const kaosMTombstone = dbRows.find((r) => r.sku_id === fx.ids.skus['KAOS-M'])
    expect(parentRow?.status).toBe('AVAILABLE')
    expect(kaosSOverride?.status).toBe('UNAVAILABLE')
    expect(kaosMTombstone?.deleted_at).not.toBeNull()

    const audit = await listAudit(fx.auditActor, { limit: 50 })
    const importAudits = audit.rows.filter(
      (r) => r.channel === 'IMPORT' && r.action === 'availability.changed',
    )
    expect(importAudits).toHaveLength(2)
    expect(new Set(importAudits.map((r) => r.batchId)).size).toBe(1)
    expect(importAudits.every((r) => (r.afterData as { source?: unknown } | null)?.source === undefined)).toBe(
      true,
    )
    const tombAudit = importAudits.find((r) => r.afterData === null)
    expect(tombAudit).toBeDefined()
    expect(tombAudit!.beforeData).toMatchObject({ status: 'UNAVAILABLE' })
  })

  it('4. updates product row without creating SKU override for non-variant product', async () => {
    const fx = await setupAvailMatrixFixture('am-single')
    const csv = ['sku_code,Kuta', 'KOPI,UNAVAILABLE'].join('\n')

    const preview = await previewAvailabilityImport(fx.owner, csv, 'availability.csv')
    expect(preview.valid).toBe(true)
    expect(preview.summary.item_outlet_availability).toMatchObject({ update: 1 })
    await commitAvailabilityImport(fx.owner, preview.token!)

    const dbRows = await withTestTenant(fx.tenantId, async (tx) => {
      const res = await tx.execute(sql`
        SELECT sku_id, status FROM item_outlet_availability
        WHERE tenant_id = ${fx.tenantId}::uuid AND product_id = ${fx.ids.prods.KOPI}::uuid AND outlet_id = ${fx.kuta.id}::uuid AND deleted_at IS NULL
      `)
      return res.rows as Array<{ sku_id: string | null; status: string }>
    })
    expect(dbRows).toEqual([{ sku_id: null, status: 'UNAVAILABLE' }])
  })

  it('5. rejects setting inactive product or SKU to AVAILABLE with ITEM_INACTIVE', async () => {
    const fx = await setupAvailMatrixFixture('am-inactive')
    const csv = ['sku_code,Kuta', 'DEAD,AVAILABLE'].join('\n')

    const preview = await previewAvailabilityImport(fx.owner, csv, 'availability.csv')
    expect(preview.valid).toBe(false)
    expect(preview.errors).toEqual([
      { row: 2, column: 'Kuta', code: 'ITEM_INACTIVE', messageKey: 'import.error.itemInactive' },
    ])
  })

  it('6. accepts lowercase status values and rejects invalid tokens like YES', async () => {
    const fx = await setupAvailMatrixFixture('am-fmt')
    const okPrev = await previewAvailabilityImport(
      fx.owner,
      ['sku_code,Kuta', 'KOPI,available'].join('\n'),
      'ok.csv',
    )
    expect(okPrev.valid).toBe(true)

    const badPrev = await previewAvailabilityImport(
      fx.owner,
      ['sku_code,Kuta', 'KOPI,YES'].join('\n'),
      'bad.csv',
    )
    expect(badPrev.valid).toBe(false)
    expect(badPrev.errors).toEqual([
      { row: 2, column: 'Kuta', code: 'INVALID_FORMAT', messageKey: 'import.error.invalidFormat' },
    ])
  })

  it('rejects a SKU code that a spreadsheet turned into scientific notation', async () => {
    const fx = await setupAvailMatrixFixture('am-sci')
    const csv = ['sku_code,Kuta', '4E+11,AVAILABLE', '4E+11,AVAILABLE'].join('\n')

    const preview = await previewAvailabilityImport(fx.owner, csv, 'am-sci.csv')
    expect(preview.errors).toEqual([
      { row: 2, column: 'sku_code', code: 'INVALID_FORMAT', messageKey: 'import.error.scientificNotation' },
      { row: 3, column: 'sku_code', code: 'INVALID_FORMAT', messageKey: 'import.error.scientificNotation' },
    ])
  })

  it('7. rejects inactive outlet header on row 1 with UNKNOWN_OUTLET', async () => {
    const fx = await setupAvailMatrixFixture('am-inactive-out')
    const badPrev = await previewAvailabilityImport(
      fx.owner,
      ['sku_code,Lama', 'KOPI,AVAILABLE'].join('\n'),
      'bad-out.csv',
    )
    expect(badPrev.valid).toBe(false)
    expect(badPrev.errors).toEqual([
      { row: 1, column: 'Lama', code: 'UNKNOWN_OUTLET', messageKey: 'import.error.unknownOutletColumn' },
    ])
  })

  it('9. limits matrix export and import to actor scoped outlets', async () => {
    const fx = await setupAvailMatrixFixture('am-scope')
    const kutaManager: CatalogActor = {
      ...fx.owner,
      outletIds: [fx.kuta.id],
    }

    const exported = await collectCsv(
      await openCatalogExport(kutaManager, { kind: 'availability', filter: {}, template: false }),
    )
    expect(exported.trim().split('\n')[0]).toBe('sku_code,product_name,variant_label,Kuta')

    const badImport = await previewAvailabilityImport(
      kutaManager,
      ['sku_code,Ubud', 'KOPI,UNAVAILABLE'].join('\n'),
      'scope-err.csv',
    )
    expect(badImport.valid).toBe(false)
    expect(badImport.errors).toEqual([
      { row: 1, column: 'Ubud', code: 'OUTLET_OUT_OF_SCOPE', messageKey: 'import.error.outletOutOfScope' },
    ])
  })
})
