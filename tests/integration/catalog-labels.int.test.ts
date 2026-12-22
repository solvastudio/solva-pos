import { webcrypto } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator, toMoney } from '~/lib/kernel'
import {
  addBarcode,
  createCategory,
  createProduct,
  createUom,
  listLabelRows,
  listPrintableLabelRows,
  listSkuUoms,
  setPrice,
  updateProduct,
  type CatalogActor,
} from '~/modules/catalog/public'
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
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { uniqueSlug } from './helpers/tenants'

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: idGen.newId(), email: 'op-labels@example.test' }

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
  const outA = await createOutlet(idActor, {
    legalEntityId: le.id,
    code: 'OUTA',
    name: 'Outlet A',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'INCLUSIVE',
  })
  const outB = await createOutlet(idActor, {
    legalEntityId: le.id,
    code: 'OUTB',
    name: 'Outlet B',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'INCLUSIVE',
  })
  const owner: CatalogActor = {
    tenantId: created.tenantId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(PERMISSION_CODES),
    outletIds: null,
  }
  const cat = await createCategory(owner, { name: 'Minuman' })
  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  return { tenantId: created.tenantId, outA, outB, owner, cat, pcs }
}

describe('catalog label printing query (BR-CAT-033)', () => {
  beforeEach(() => {
    __clearTenantCacheForTests()
    __clearDeviceAuthCacheForTests()
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  it('returns primary barcode, effective outlet price, search filters, and enforces outlet scope', async () => {
    const env = await setupEnv('labels')

    // 1. SUSU with primary + secondary barcode and default vs outlet price
    const susu = await createProduct(env.owner, {
      categoryId: env.cat.id,
      code: 'SUSU',
      name: 'Susu Segar',
      baseUomId: env.pcs.id,
      barcode: '8991001000002',
    })
    const susuUoms = await listSkuUoms(env.owner, susu.skus[0]!.id)
    const susuBaseUom = susuUoms[0]!.id
    // Secondary (non-primary) barcode should not replace primary
    await addBarcode(env.owner, { skuUomId: susuBaseUom, barcode: '8991001000019' })
    await setPrice(env.owner, {
      skuId: susu.skus[0]!.id,
      uomId: env.pcs.id,
      outletId: null,
      price: toMoney(18500),
    })
    await setPrice(env.owner, {
      skuId: susu.skus[0]!.id,
      uomId: env.pcs.id,
      outletId: env.outA.id,
      price: toMoney(19000),
    })

    // 2. Product without barcode
    await createProduct(env.owner, {
      categoryId: env.cat.id,
      code: 'AIR',
      name: 'Air Putih',
      baseUomId: env.pcs.id,
    })

    // 3. Inactive product excluded
    const nonAktif = await createProduct(env.owner, {
      categoryId: env.cat.id,
      code: 'MATI',
      name: 'Produk Nonaktif',
      baseUomId: env.pcs.id,
      barcode: '8991001000026',
    })
    await updateProduct(env.owner, { id: nonAktif.product.id, isActive: false })

    // Case 1 & 3: name search returns SUSU with primary barcode & outlet override price
    const susuByName = await listLabelRows(env.owner, { outletId: env.outA.id, search: 'sus' })
    expect(susuByName).toHaveLength(1)
    expect(susuByName[0]).toMatchObject({
      productName: 'Susu Segar',
      skuCode: 'SUSU',
      barcode: '8991001000002',
      price: 19000,
    })

    // Case 2 & 4: unfiltered includes SUSU and AIR (barcode null), excludes inactive MATI
    const allRows = await listLabelRows(env.owner, { outletId: env.outA.id })
    expect(allRows.map((r) => r.skuCode)).toEqual(['AIR', 'SUSU'])
    expect(allRows.find((r) => r.skuCode === 'AIR')?.barcode).toBeNull()

    // Case 5: exact barcode search finds SUSU; a barcode prefix no longer matches (BR-CAT-056)
    const susuByBarcode = await listLabelRows(env.owner, {
      outletId: env.outA.id,
      search: '8991001000002',
    })
    expect(susuByBarcode.map((r) => r.skuCode)).toEqual(['SUSU'])
    expect(await listLabelRows(env.owner, { outletId: env.outA.id, search: '89910010' })).toEqual([])

    // Case 6: outlet-scoped actor cannot query another outlet
    const scopedActor: CatalogActor = {
      tenantId: env.tenantId,
      appUserId: env.owner.appUserId,
      permissions: new Set(['catalog.manage']),
      outletIds: [env.outA.id],
    }
    await expect(listLabelRows(scopedActor, { outletId: env.outB.id })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
  })

  it('filters by category subtree, type and sellable, and returns every printable row (BR-CAT-063)', async () => {
    const env = await setupEnv('labels-filter')
    const kopi = await createCategory(env.owner, { name: 'Kopi', parentId: env.cat.id })
    const snack = await createCategory(env.owner, { name: 'Snack' })
    await createProduct(env.owner, {
      categoryId: kopi.id,
      code: 'ARABIKA',
      name: 'Arabika',
      baseUomId: env.pcs.id,
      barcode: '8991001000002',
    })
    await createProduct(env.owner, {
      categoryId: snack.id,
      code: 'KERIPIK',
      name: 'Keripik',
      baseUomId: env.pcs.id,
      barcode: '8991001000019',
      isSellable: false,
    })
    await createProduct(env.owner, {
      categoryId: env.cat.id,
      code: 'AIR',
      name: 'Air',
      baseUomId: env.pcs.id,
    })
    const outletId = env.outA.id
    const codes = (rows: Array<{ skuCode: string }>) => rows.map((r) => r.skuCode)

    expect(codes(await listLabelRows(env.owner, { outletId, categoryId: env.cat.id }))).toEqual([
      'AIR',
      'ARABIKA',
    ])
    expect(codes(await listLabelRows(env.owner, { outletId, sellable: 'NO' }))).toEqual(['KERIPIK'])
    expect(await listLabelRows(env.owner, { outletId, type: 'MENU_FNB' })).toEqual([])

    const all = await listPrintableLabelRows(env.owner, { outletId })
    expect(all.total).toBe(2)
    expect(codes(all.rows)).toEqual(['ARABIKA', 'KERIPIK'])

    const inCategory = await listPrintableLabelRows(env.owner, { outletId, categoryId: env.cat.id })
    expect(inCategory.total).toBe(1)
    expect(codes(inCategory.rows)).toEqual(['ARABIKA'])
  })
})
