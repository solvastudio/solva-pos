import { webcrypto } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import {
  addBarcode,
  type CatalogActor,
  createCategory,
  createProduct,
  createUom,
  getAvailabilityMatrix,
  getPriceMatrix,
  listAdminProducts,
  listLabelRows,
  listSkuUoms,
  openCatalogExport,
  removeBarcode,
  updateSku,
} from '~/modules/catalog/public'
import {
  createLegalEntity,
  createOutlet,
  createTenant,
  getTenantAuthMetadataBySlug,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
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

const testOp = { platformUserId: testIdGen.newId(), email: 'op-cat-search@example.test' }

async function setupSearchTenant(prefix: string) {
  const slug = uniqueSlug(prefix)
  const created = await createTenant(testOp, {
    name: `Search ${slug}`,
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
  const le = await createLegalEntity(idActor, { name: 'PT Search', isPkp: false })
  const outA = await createOutlet(idActor, {
    legalEntityId: le.id,
    code: 'OUTA',
    name: 'Outlet A',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'INCLUSIVE',
  })
  const cat = await createCategory(owner, { name: 'Umum' })
  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  return { tenantId: created.tenantId, owner, outA, cat, pcs }
}

type Fx = Awaited<ReturnType<typeof setupSearchTenant>>

/** Kaos (variants S/M), Topi, Susu with a literal percent sign in its name. */
async function seedCatalog(fx: Fx) {
  const kaos = await createProduct(fx.owner, {
    categoryId: fx.cat.id,
    code: 'KAOS',
    name: 'Kaos Polos',
    hasVariants: true,
    baseUomId: fx.pcs.id,
    attributes: [{ name: 'Size', values: ['S', 'M'] }],
  })
  const topi = await createProduct(fx.owner, {
    categoryId: fx.cat.id,
    code: 'TOPI',
    name: 'Topi Rimba',
    baseUomId: fx.pcs.id,
  })
  const susu = await createProduct(fx.owner, {
    categoryId: fx.cat.id,
    code: 'SUSU',
    name: 'Susu 50% Lemak',
    baseUomId: fx.pcs.id,
  })
  const sSku = kaos.skus[0]!
  const mSku = kaos.skus[1]!
  const sUnit = (await listSkuUoms(fx.owner, sSku.id))[0]!
  const mUnit = (await listSkuUoms(fx.owner, mSku.id))[0]!
  const topiUnit = (await listSkuUoms(fx.owner, topi.skus[0]!.id))[0]!
  await addBarcode(fx.owner, { skuUomId: sUnit.id, barcode: '8991001000002' })
  await addBarcode(fx.owner, { skuUomId: mUnit.id, barcode: 'Kaos-M-001' })
  await addBarcode(fx.owner, { skuUomId: topiUnit.id, barcode: 'TOPI-MAIN' })
  const topiAlt = await addBarcode(fx.owner, { skuUomId: topiUnit.id, barcode: 'Topi-Alt' })
  const gone = await addBarcode(fx.owner, { skuUomId: topiUnit.id, barcode: 'GONE-1' })
  await removeBarcode(fx.owner, { id: gone.id })
  return { kaos, topi, susu, sSku, mSku, topiAlt }
}

describe('catalog search: name, product code, SKU code and exact barcode (BR-CAT-056)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  it('product list: barcode is exact and case/GTIN insensitive; SKU code is a substring; % and _ are literal', async () => {
    const fx = await setupSearchTenant('srch-list')
    const d = await seedCatalog(fx)
    const ids = async (search: string) =>
      (await listAdminProducts(fx.owner, { search })).items.map((i) => i.id)

    // Exact barcode, other letter case, and scanner control characters.
    expect(await ids('8991001000002')).toEqual([d.kaos.product.id])
    expect(await ids('KAOS-M-001')).toEqual([d.kaos.product.id])
    expect(await ids('kaos-m-001')).toEqual([d.kaos.product.id])
    expect(await ids('8991001000002\t')).toEqual([d.kaos.product.id])
    expect(await ids('  TOPI-ALT ')).toEqual([d.topi.product.id])
    // GTIN spelling with a leading zero finds the same product.
    expect(await ids('08991001000002')).toEqual([d.kaos.product.id])

    // SKU code substring, any letter case.
    expect(await ids(d.mSku.skuCode.toLowerCase())).toEqual([d.kaos.product.id])

    // Name and product code substrings still work.
    expect(await ids('polos')).toEqual([d.kaos.product.id])
    expect(await ids('topi')).toEqual([d.topi.product.id])

    // A barcode prefix is not a match; a removed barcode is not searched.
    expect(await ids('89910')).toEqual([])
    expect(await ids('GONE-1')).toEqual([])

    // % and _ are literal characters.
    expect(await ids('50%')).toEqual([d.susu.product.id])
    expect(await ids('%')).toEqual([d.susu.product.id])
    expect(await ids('_')).toEqual([])
  })

  it('product list still finds a product by the barcode of an inactive SKU', async () => {
    const fx = await setupSearchTenant('srch-inactive')
    const celana = await createProduct(fx.owner, {
      categoryId: fx.cat.id,
      code: 'CLN',
      name: 'Celana',
      hasVariants: true,
      baseUomId: fx.pcs.id,
      attributes: [{ name: 'Size', values: ['S', 'M'] }],
    })
    const unit = (await listSkuUoms(fx.owner, celana.skus[1]!.id))[0]!
    await addBarcode(fx.owner, { skuUomId: unit.id, barcode: 'CLN-M-7' })
    await updateSku(fx.owner, { skuId: celana.skus[1]!.id, isActive: false })

    const res = await listAdminProducts(fx.owner, { search: 'cln-m-7' })
    expect(res.items.map((i) => i.id)).toEqual([celana.product.id])
  })

  it('availability matrix and price matrix use the same rules', async () => {
    const fx = await setupSearchTenant('srch-matrix')
    const d = await seedCatalog(fx)

    const avail = await getAvailabilityMatrix(fx.owner, { search: 'kaos-m-001' })
    expect(avail.rows.map((r) => r.productId)).toEqual([d.kaos.product.id])
    expect((await getAvailabilityMatrix(fx.owner, { search: '50%' })).rows.map((r) => r.productId)).toEqual([
      d.susu.product.id,
    ])

    // Price matrix rows are (SKU, unit): an exact barcode returns only the owning row.
    const byBarcode = await getPriceMatrix(fx.owner, { search: '8991001000002' })
    expect(byBarcode.rows.map((r) => r.skuId)).toEqual([d.sSku.id])
    const byName = await getPriceMatrix(fx.owner, { search: 'kaos' })
    expect(byName.rows.map((r) => r.skuId).sort()).toEqual([d.sSku.id, d.mSku.id].sort())
    // A barcode fragment no longer matches (it used to be a substring match).
    expect((await getPriceMatrix(fx.owner, { search: '89910' })).rows).toEqual([])
  })

  it('label panel matches any active barcode of a unit and returns only that unit', async () => {
    const fx = await setupSearchTenant('srch-label')
    const d = await seedCatalog(fx)

    const byMain = await listLabelRows(fx.owner, { outletId: fx.outA.id, search: 'KAOS-M-001' })
    expect(byMain.map((r) => r.skuCode)).toEqual([d.mSku.skuCode])

    // A non-primary barcode now matches too.
    const byAlt = await listLabelRows(fx.owner, { outletId: fx.outA.id, search: 'topi-alt' })
    expect(byAlt.map((r) => r.productName)).toEqual(['Topi Rimba'])
    expect(byAlt[0]!.barcode).toBe('TOPI-MAIN')
    expect(d.topiAlt.isPrimary).toBe(false)

    // SKU code is a substring.
    const bySku = await listLabelRows(fx.owner, { outletId: fx.outA.id, search: d.sSku.skuCode.toLowerCase() })
    expect(bySku.map((r) => r.skuCode)).toContain(d.sSku.skuCode)
  })

  it('explains the match: barcode wins, a single SKU-code match is explained, ambiguous matches are not', async () => {
    const fx = await setupSearchTenant('srch-hint')
    const d = await seedCatalog(fx)
    // Name AND barcode both match the text `kode9`; the barcode explanation must win.
    const kode = await createProduct(fx.owner, {
      categoryId: fx.cat.id,
      code: 'KD9',
      name: 'Kode9 Spesial',
      baseUomId: fx.pcs.id,
    })
    const kodeUnit = (await listSkuUoms(fx.owner, kode.skus[0]!.id))[0]!
    await addBarcode(fx.owner, { skuUomId: kodeUnit.id, barcode: 'Kode9' })

    const matchedOf = async (search: string, productId: string) =>
      (await listAdminProducts(fx.owner, { search })).items.find((i) => i.id === productId)?.matched ?? null

    // Exact barcode: SKU + original barcode spelling + unit code, whatever case was typed.
    expect(await matchedOf('kaos-m-001', d.kaos.product.id)).toMatchObject({
      skuId: d.mSku.id,
      skuCode: d.mSku.skuCode,
      skuIsActive: true,
      barcode: 'Kaos-M-001',
      uomCode: 'pcs',
    })
    expect((await matchedOf('8991001000002', d.kaos.product.id))?.skuId).toBe(d.sSku.id)

    // Barcode wins even though the name also contains the text.
    expect((await matchedOf('kode9', kode.product.id))?.barcode).toBe('Kode9')

    // A SKU code matching exactly one SKU is explained without barcode or unit.
    expect(await matchedOf(d.mSku.skuCode.toLowerCase(), d.kaos.product.id)).toMatchObject({
      skuId: d.mSku.id,
      barcode: null,
      uomCode: null,
    })

    // Two SKUs of the product match (`kaos` is in both SKU codes): no explanation.
    expect(await matchedOf('kaos', d.kaos.product.id)).toBeNull()

    // No search text: nothing is explained.
    const plain = await listAdminProducts(fx.owner, {})
    expect(plain.items.every((i) => i.matched === null)).toBe(true)

    // The availability matrix explains the match the same way.
    const avail = await getAvailabilityMatrix(fx.owner, { search: 'Kaos-M-001' })
    expect(avail.rows[0]!.matched).toMatchObject({ skuId: d.mSku.id, barcode: 'Kaos-M-001', uomCode: 'pcs' })
  })

  it('flags the matched SKU as inactive instead of hiding the explanation', async () => {
    const fx = await setupSearchTenant('srch-hint-off')
    const celana = await createProduct(fx.owner, {
      categoryId: fx.cat.id,
      code: 'CLN',
      name: 'Celana',
      hasVariants: true,
      baseUomId: fx.pcs.id,
      attributes: [{ name: 'Size', values: ['S', 'M'] }],
    })
    const unit = (await listSkuUoms(fx.owner, celana.skus[1]!.id))[0]!
    await addBarcode(fx.owner, { skuUomId: unit.id, barcode: 'CLN-M-7' })
    await updateSku(fx.owner, { skuId: celana.skus[1]!.id, isActive: false })

    const res = await listAdminProducts(fx.owner, { search: 'cln-m-7' })
    expect(res.items[0]!.matched).toMatchObject({ skuId: celana.skus[1]!.id, skuIsActive: false, barcode: 'CLN-M-7' })
  })

  it('CSV export under a barcode filter exports every SKU of the matching product', async () => {
    const fx = await setupSearchTenant('srch-export')
    const d = await seedCatalog(fx)

    const csv = await collectCsv(
      await openCatalogExport(fx.owner, {
        kind: 'catalog',
        filter: { search: 'kaos-m-001' },
        template: false,
      }),
    )
    expect(csv).toContain(d.sSku.skuCode)
    expect(csv).toContain(d.mSku.skuCode)
    expect(csv).not.toContain('TOPI')
    expect(csv).not.toContain('SUSU')
  })
})
