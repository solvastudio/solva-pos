import { webcrypto } from 'node:crypto'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import { listAudit } from '~/modules/audit/public'
import {
  type CatalogActor,
  createCategory,
  createProduct,
  createUom,
  openCatalogExport,
  previewAvailabilityImport,
  previewPriceImport,
  previewUomImport,
  setPrice,
} from '~/modules/catalog/public'
import { CATALOG_CSV_COLUMNS } from '~/modules/catalog/shared'
import {
  __clearDeviceAuthCacheForTests,
  __clearTenantCacheForTests,
  createLegalEntity,
  createOutlet,
  createTenant,
  getTenantAuthMetadataBySlug,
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

const testOp = { platformUserId: testIdGen.newId(), email: 'op-cat-exp@example.test' }

async function setupExportFixture(prefix: string) {
  const slug = uniqueSlug(prefix)
  const created = await createTenant(testOp, {
    name: `Exp ${slug}`,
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
    permissions: new Set(['catalog.view', 'catalog.manage', 'catalog.export']),
    outletIds: null,
  }

  const le = await createLegalEntity(idActor, { name: 'PT Export', isPkp: false })
  await createOutlet(idActor, {
    legalEntityId: le.id,
    code: 'OUT1',
    name: 'Kuta',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'INCLUSIVE',
  })

  const pcs = await createUom(owner, { code: 'pcs', name: 'Pcs', allowFraction: false })
  const rootCat = await createCategory(owner, { name: 'Minuman' })
  const subCat = await createCategory(owner, { name: 'Kopi', parentId: rootCat.id })
  const snackCat = await createCategory(owner, { name: 'Snack' })

  const p1 = await createProduct(owner, {
    categoryId: subCat.id,
    code: 'KP-1',
    name: 'Kopi Tubruk',
    productType: 'MENU_FNB',
    baseUomId: pcs.id,
    isActive: true,
  })
  await setPrice(owner, {
    skuId: p1.skus[0]!.id,
    uomId: pcs.id,
    outletId: null,
    price: 15000,
  })

  await createProduct(owner, {
    categoryId: snackCat.id,
    code: 'SN-2',
    name: 'Keripik Nonaktif',
    productType: 'RETAIL',
    baseUomId: pcs.id,
    isActive: false,
  })

  return { tenantId: created.tenantId, owner, idActor, rootCat, snackCat, pcs }
}

describe('catalog streaming export (BR-CAT-041, BR-AUD-010)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
    resetLimitersForTests()
    __clearDeviceAuthCacheForTests()
    __clearTenantCacheForTests()
  })

  afterEach(() => {
    resetCompositionForTests()
  })

  afterAll(async () => {
    await closePools()
  })

  it('applies the sellable filter of the product table to the export', async () => {
    const fx = await setupExportFixture('cexs')
    await createProduct(fx.owner, {
      categoryId: fx.snackCat.id,
      code: 'BHN-1',
      name: 'Gula Bahan',
      productType: 'RETAIL',
      baseUomId: fx.pcs.id,
      isSellable: false,
    })
    const run = async (sellable?: 'YES' | 'NO') =>
      collectCsv(
        await openCatalogExport(fx.owner, {
          kind: 'catalog',
          filter: { sellable },
          template: false,
        }),
      )

    const no = await run('NO')
    expect(no.trimEnd().split('\n')).toHaveLength(2)
    expect(no).toContain('BHN-1')

    const yes = await run('YES')
    expect(yes.trimEnd().split('\n')).toHaveLength(3)
    expect(yes).not.toContain('BHN-1')

    expect((await run()).trimEnd().split('\n')).toHaveLength(4)
  })

  it('requires catalog.export, streams BOM + English header + filtered rows including inactive products, and audits catalog.exported', async () => {
    const fx = await setupExportFixture('cexp')

    const noExportActor: CatalogActor = {
      ...fx.owner,
      permissions: new Set(['catalog.view', 'catalog.manage']),
    }
    await expect(
      openCatalogExport(noExportActor, { kind: 'catalog', filter: {}, template: false }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Full export starts with UTF-8 BOM and includes inactive products.
    const gen = await openCatalogExport(fx.owner, { kind: 'catalog', filter: {}, template: false })
    let raw = ''
    for await (const chunk of gen) raw += chunk
    expect(raw.charCodeAt(0)).toBe(0xfeff)
    const lines = raw.slice(1).trimEnd().split('\n')
    expect(lines[0]).toBe(CATALOG_CSV_COLUMNS.join(','))
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain('Minuman > Kopi,KP-1,Kopi Tubruk,MENU_FNB,pcs,KP-1,,')
    expect(lines[1]).toContain(',15000,Y,Y,N,Y')
    expect(lines[2]).toContain('Snack,SN-2,Keripik Nonaktif,RETAIL,pcs,SN-2,,,,Y,Y,N,N')

    // Search filter.
    const searchCsv = await collectCsv(
      await openCatalogExport(fx.owner, {
        kind: 'catalog',
        filter: { search: 'Keripik' },
        template: false,
      }),
    )
    expect(searchCsv.trimEnd().split('\n')).toHaveLength(2)
    expect(searchCsv).toContain('SN-2')
    expect(searchCsv).not.toContain('KP-1')

    // Parent category filter includes child category products.
    const catCsv = await collectCsv(
      await openCatalogExport(fx.owner, {
        kind: 'catalog',
        filter: { categoryId: fx.rootCat.id },
        template: false,
      }),
    )
    expect(catCsv.trimEnd().split('\n')).toHaveLength(2)
    expect(catCsv).toContain('KP-1')
    expect(catCsv).not.toContain('SN-2')

    // Product type filter.
    const typeCsv = await collectCsv(
      await openCatalogExport(fx.owner, {
        kind: 'catalog',
        filter: { productType: 'RETAIL' },
        template: false,
      }),
    )
    expect(typeCsv.trimEnd().split('\n')).toHaveLength(2)
    expect(typeCsv).toContain('SN-2')
    expect(typeCsv).not.toContain('KP-1')

    // Audit log recorded catalog.exported entries after stream completion.
    const audits = await listAudit(fx.idActor, { limit: 20 })
    const exportAudits = audits.rows.filter((a) => a.action === 'catalog.exported')
    expect(exportAudits).toHaveLength(4)
    const first = exportAudits.find((a) => (a.afterData as { rowCount?: number })?.rowCount === 2)
    expect(first?.entityType).toBe('catalog_export')
    expect(first?.afterData).toMatchObject({
      kind: 'catalog',
      rowCount: 2,
      template: false,
    })
  })

  it('gives a header-only template for uom, price and availability, which imports as no change', async () => {
    const fx = await setupExportFixture('cexp-tpl')
    const template = async (kind: 'uom' | 'price' | 'availability') =>
      collectCsv(await openCatalogExport(fx.owner, { kind, filter: {}, template: true }))

    const uom = await template('uom')
    const price = await template('price')
    const availability = await template('availability')
    for (const csv of [uom, price, availability]) {
      expect(csv.trimEnd().split('\n')).toHaveLength(1)
    }

    const importer: CatalogActor = { ...fx.owner, permissions: new Set(PERMISSION_CODES) }
    const previews = [
      await previewUomImport(importer, uom, 'uoms.csv', 'add'),
      await previewPriceImport(importer, price, 'prices.csv'),
      await previewAvailabilityImport(importer, availability, 'availability.csv'),
    ]
    for (const preview of previews) expect(preview.errors).toEqual([])
  })
})
