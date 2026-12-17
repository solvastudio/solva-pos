import { webcrypto } from 'node:crypto'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import { listAudit, type AuditActorContext } from '~/modules/audit/public'
import {
  __clearHasTransactionsPortForTests,
  __clearImportPlansForTests,
  addSkuUom,
  commitPriceImport,
  createCategory,
  createProduct,
  createUom,
  listPricesForSku,
  openCatalogExport,
  previewPriceImport,
  setPrice,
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
import { uniqueSlug } from './helpers/tenants'

const testIdGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: testIdGen.newId(), email: 'op-price-mat@example.test' }

async function setupPriceMatrixFixture(prefix: string) {
  const slug = uniqueSlug(prefix)
  const created = await createTenant(testOp, {
    name: `PriceMat ${slug}`,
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

  const le = await createLegalEntity(idActor, { name: 'PT PriceMat', isPkp: false })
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

  const cat = await createCategory(owner, { name: 'Minuman' })
  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  const dus = await createUom(owner, { code: 'dus', name: 'Dus' })

  const prodA = await createProduct(owner, {
    categoryId: cat.id,
    code: 'KP-100',
    name: 'Kopi Aren',
    productType: 'RETAIL',
    baseUomId: pcs.id,
  })
  const skuAId = prodA.skus[0]!.id
  await addSkuUom(owner, { skuId: skuAId, uomId: dus.id, conversionFactor: '12' })

  await setPrice(owner, { skuId: skuAId, uomId: pcs.id, outletId: null, price: 18000 })
  await setPrice(owner, { skuId: skuAId, uomId: pcs.id, outletId: kuta.id, price: 20000 })

  return {
    tenantId: created.tenantId,
    owner,
    idActor,
    auditActor,
    le,
    kuta,
    ubud,
    lama,
    pcs,
    dus,
    skuAId,
  }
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

describe('Price Matrix CSV export/import (BR-CAT-039)', () => {
  it('1-2. exports matrix without inactive outlet and round-trips cleanly without version bump', async () => {
    const fx = await setupPriceMatrixFixture('pm-rt')

    const csv = await collectCsv(
      await openCatalogExport(fx.owner, { kind: 'price', filter: {}, template: false }),
    )
    const lines = csv.trim().split('\n')
    expect(lines).toHaveLength(3)
    expect(lines[0]).toBe('sku_code,uom,product_name,variant_label,default_price,Kuta,Ubud')
    expect(lines[0]).not.toContain('Lama')
    expect(lines[1]).toBe('KP-100,pcs,Kopi Aren,,18000,20000,')
    expect(lines[2]).toBe('KP-100,dus,Kopi Aren,,,,')

    const preview = await previewPriceImport(fx.owner, csv, 'prices.csv')
    expect(preview.valid).toBe(true)
    expect(preview.summary.price_entry).toEqual({ create: 0, update: 0, unchanged: 2 })

    const committed = await commitPriceImport(fx.owner, preview.token!)
    expect(committed.versionBumped).toBe(false)
    expect(committed.version).toBeNull()
  })

  it('3. creates Ubud pcs and default dus prices with IMPORT audit sharing one batchId', async () => {
    const fx = await setupPriceMatrixFixture('pm-add')
    const csv = [
      'sku_code,uom,product_name,variant_label,default_price,Kuta,Ubud',
      'KP-100,pcs,Kopi Aren,,18000,20000,21000',
      'KP-100,dus,Kopi Aren,,400000,,',
    ].join('\n')

    const preview = await previewPriceImport(fx.owner, csv, 'prices.csv')
    expect(preview.valid).toBe(true)
    expect(preview.summary.price_entry).toEqual({ create: 2, update: 0, unchanged: 2 })

    const committed = await commitPriceImport(fx.owner, preview.token!)
    expect(committed.versionBumped).toBe(true)

    const audit = await listAudit(fx.auditActor, { limit: 50 })
    const importAudits = audit.rows.filter(
      (r) => r.channel === 'IMPORT' && r.action === 'price.changed',
    )
    expect(importAudits).toHaveLength(2)
    expect(new Set(importAudits.map((r) => r.batchId)).size).toBe(1)
    expect(importAudits.every((r) => (r.afterData as { source?: unknown } | null)?.source === undefined)).toBe(
      true,
    )
    const afterPrices = importAudits.map((r) => (r.afterData as { price: number }).price).sort((a, b) => a - b)
    expect(afterPrices).toEqual([21000, 400000])
  })

  it('4. updates outlet price to 0', async () => {
    const fx = await setupPriceMatrixFixture('pm-zero')
    const csv = [
      'sku_code,uom,default_price,Kuta',
      'KP-100,pcs,18000,0',
    ].join('\n')

    const preview = await previewPriceImport(fx.owner, csv, 'prices.csv')
    expect(preview.valid).toBe(true)
    expect(preview.summary.price_entry).toEqual({ create: 0, update: 1, unchanged: 1 })

    await commitPriceImport(fx.owner, preview.token!)
    const rows = await listPricesForSku(fx.owner, fx.skuAId)
    const kutaPcs = rows.find((r) => r.uomId === fx.pcs.id && r.outletId === fx.kuta.id)
    expect(kutaPcs?.price).toBe(0)
  })

  it('5. rejects formatted number cell like 110.000 with INVALID_FORMAT on exact column', async () => {
    const fx = await setupPriceMatrixFixture('pm-fmt')
    const csv = [
      'sku_code,uom,default_price,Kuta',
      'KP-100,pcs,110.000,Rp20000',
    ].join('\n')

    const preview = await previewPriceImport(fx.owner, csv, 'prices.csv')
    expect(preview.valid).toBe(false)
    expect(preview.errors).toEqual([
      { row: 2, column: 'default_price', code: 'INVALID_FORMAT', messageKey: 'import.error.invalidFormat' },
      { row: 2, column: 'Kuta', code: 'INVALID_FORMAT', messageKey: 'import.error.invalidFormat' },
    ])
  })

  it('6. rejects unknown or inactive outlet headers on row 1 with UNKNOWN_OUTLET', async () => {
    const fx = await setupPriceMatrixFixture('pm-unk-out')
    const csv = [
      'sku_code,uom,default_price,Kutaa,Lama',
      'KP-100,pcs,18000,20000,19000',
    ].join('\n')

    const preview = await previewPriceImport(fx.owner, csv, 'prices.csv')
    expect(preview.valid).toBe(false)
    expect(preview.errors).toEqual([
      { row: 1, column: 'Kutaa', code: 'UNKNOWN_OUTLET', messageKey: 'import.error.unknownOutletColumn' },
      { row: 1, column: 'Lama', code: 'UNKNOWN_OUTLET', messageKey: 'import.error.unknownOutletColumn' },
    ])
  })

  it('7. matches outlet header case-insensitively and ignores error_column/error_message', async () => {
    const fx = await setupPriceMatrixFixture('pm-case')
    const csv = [
      'sku_code,uom,kuta,error_column,error_message',
      'KP-100,pcs,25000,default_price,old err',
    ].join('\n')

    const preview = await previewPriceImport(fx.owner, csv, 'prices.csv')
    expect(preview.valid).toBe(true)
    expect(preview.warnings).toEqual([])
    expect(preview.summary.price_entry).toEqual({ create: 0, update: 1, unchanged: 0 })
  })

  it('8. quotes outlet names containing comma or accents and round-trips cleanly', async () => {
    const fx = await setupPriceMatrixFixture('pm-quote')
    const quoted1 = await createOutlet(fx.idActor, {
      legalEntityId: fx.le.id,
      code: 'OUT04',
      name: 'Kuta, Bali',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'INCLUSIVE',
    })
    await createOutlet(fx.idActor, {
      legalEntityId: fx.le.id,
      code: 'OUT05',
      name: 'Café',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'INCLUSIVE',
    })
    await setPrice(fx.owner, { skuId: fx.skuAId, uomId: fx.pcs.id, outletId: quoted1.id, price: 22500 })

    const exported = await collectCsv(
      await openCatalogExport(fx.owner, { kind: 'price', filter: {}, template: false }),
    )
    expect(exported).toContain('"Kuta, Bali"')
    expect(exported).toContain('Café')

    const rt = await previewPriceImport(fx.owner, exported, 'prices.csv')
    expect(rt.valid).toBe(true)
    expect(rt.summary.price_entry).toEqual({ create: 0, update: 0, unchanged: 3 })
  })

  it('9. omits default_price and out-of-scope outlets on scoped export and rejects Ubud on scoped import', async () => {
    const fx = await setupPriceMatrixFixture('pm-scope')
    const kutaManager: CatalogActor = {
      ...fx.owner,
      permissions: new Set(['catalog.manage', 'catalog.export']),
      outletIds: [fx.kuta.id],
    }

    const exported = await collectCsv(
      await openCatalogExport(kutaManager, { kind: 'price', filter: {}, template: false }),
    )
    const headerLine = exported.trim().split('\n')[0]!
    expect(headerLine).toBe('sku_code,uom,product_name,variant_label,Kuta')
    expect(headerLine).not.toContain('default_price')
    expect(headerLine).not.toContain('Ubud')

    const badImport = await previewPriceImport(
      kutaManager,
      ['sku_code,uom,Ubud', 'KP-100,pcs,21000'].join('\n'),
      'prices.csv',
    )
    expect(badImport.valid).toBe(false)
    expect(badImport.errors).toEqual([
      { row: 1, column: 'Ubud', code: 'OUTLET_OUT_OF_SCOPE', messageKey: 'import.error.outletOutOfScope' },
    ])
  })

  it('10. flags duplicate (sku_code, uom) rows on BOTH rows', async () => {
    const fx = await setupPriceMatrixFixture('pm-dup')
    const csv = [
      'sku_code,uom,default_price',
      'KP-100,pcs,18000',
      'KP-100,pcs,19000',
    ].join('\n')

    const preview = await previewPriceImport(fx.owner, csv, 'prices.csv')
    expect(preview.valid).toBe(false)
    expect(preview.errors).toEqual([
      { row: 2, column: 'sku_code', code: 'DUPLICATE_ROW', messageKey: 'import.error.duplicateRow' },
      { row: 3, column: 'sku_code', code: 'DUPLICATE_ROW', messageKey: 'import.error.duplicateRow' },
    ])
    expect(preview.errorFile?.rows).toHaveLength(2)
  })

  it('rejects a SKU code that a spreadsheet turned into scientific notation', async () => {
    const fx = await setupPriceMatrixFixture('pm-sci')
    const csv = ['sku_code,uom,default_price', '4E+11,pcs,1000', '4E+11,pcs,1000'].join('\n')

    const preview = await previewPriceImport(fx.owner, csv, 'pm-sci.csv')
    expect(preview.errors).toEqual([
      { row: 2, column: 'sku_code', code: 'INVALID_FORMAT', messageKey: 'import.error.scientificNotation' },
      { row: 3, column: 'sku_code', code: 'INVALID_FORMAT', messageKey: 'import.error.scientificNotation' },
    ])
  })

  it('tells a missing unit apart from a unit that is not on the SKU', async () => {
    const fx = await setupPriceMatrixFixture('pm-unit')
    await createUom(fx.owner, { code: 'pak' })
    const csv = ['sku_code,uom,default_price', 'KP-100,bal,1000', 'KP-100,pak,1000'].join('\n')

    const preview = await previewPriceImport(fx.owner, csv, 'prices.csv')
    expect(preview.errors).toEqual([
      { row: 2, column: 'uom', code: 'UNKNOWN_UOM', messageKey: 'import.error.unitMissing', params: { unit: 'bal' } },
      { row: 3, column: 'uom', code: 'UNKNOWN_UOM', messageKey: 'import.error.uomNotAttached', params: { unit: 'pak' } },
    ])
  })
})
