import { randomUUID, webcrypto } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import {
  addBarcode,
  type CatalogActor,
  createCategory,
  createProduct,
  createUom,
  getSkuPickerOptionsByIds,
  listSkuUoms,
  saveRecipe,
  searchIngredientOptions,
  searchSkuPickerRows,
  updateSku,
} from '~/modules/catalog/public'
import { SKU_PICKER_PAGE_SIZE } from '~/modules/catalog/shared'
import { createTenant } from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenantReadOnly } from '~/server/db'
import { uniqueSlug } from './helpers/tenants'

const testIdGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})
const testOp = { platformUserId: testIdGen.newId(), email: 'op-sku-picker@example.test' }

async function setupTenant(prefix: string) {
  const slug = uniqueSlug(prefix)
  const created = await createTenant(testOp, {
    name: `Picker ${slug}`,
    slug,
    ownerEmail: `owner-${slug}@example.test`,
    ownerDisplayName: 'Owner',
  })
  const owner: CatalogActor = {
    tenantId: created.tenantId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(PERMISSION_CODES),
    outletIds: null,
  }
  const cat = await createCategory(owner, { name: 'Umum' })
  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  return { tenantId: created.tenantId, owner, cat, pcs }
}
type Fx = Awaited<ReturnType<typeof setupTenant>>

const search = (fx: Fx, params: Parameters<typeof searchSkuPickerRows>[2]) =>
  withTenantReadOnly(fx.tenantId, (tx) => searchSkuPickerRows(tx, fx.tenantId, params))

describe('SKU picker query (BR-CAT-058)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })
  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  it('lists first page A-Z when the search box is empty', async () => {
    const fx = await setupTenant('sku-picker-az')
    await createProduct(fx.owner, { categoryId: fx.cat.id, code: 'ZEB', name: 'Zebra', baseUomId: fx.pcs.id })
    await createProduct(fx.owner, { categoryId: fx.cat.id, code: 'APL', name: 'Apel', baseUomId: fx.pcs.id })
    await createProduct(fx.owner, { categoryId: fx.cat.id, code: 'MGA', name: 'Mangga', baseUomId: fx.pcs.id })

    const res = await search(fx, { kind: 'STOCK' })
    expect(res.items.map((i) => i.productName)).toEqual(['Apel', 'Mangga', 'Zebra'])
    expect(res.hasMore).toBe(false)
    expect(res.exactSkuId).toBeNull()

    const blank = await search(fx, { kind: 'STOCK', search: '   ' })
    expect(blank.items.map((i) => i.productName)).toEqual(['Apel', 'Mangga', 'Zebra'])
  })

  it('every word must match, in any order, across name, code and variant label', async () => {
    const fx = await setupTenant('sku-picker-words')
    await createProduct(fx.owner, {
      categoryId: fx.cat.id,
      code: 'KAOS',
      name: 'Kaos Polos',
      hasVariants: true,
      baseUomId: fx.pcs.id,
      attributes: [
        { name: 'Size', values: ['S', 'L'] },
        { name: 'Warna', values: ['Merah', 'Abu'] },
      ],
    })
    await createProduct(fx.owner, { categoryId: fx.cat.id, code: 'TOPI', name: 'Topi Merah', baseUomId: fx.pcs.id })

    const reversed = await search(fx, { kind: 'STOCK', search: 'merah kaos' })
    expect(reversed.items).toHaveLength(2)
    expect(reversed.items.every((i) => i.productName === 'Kaos Polos' && i.variantLabel?.includes('Merah'))).toBe(true)

    const forward = await search(fx, { kind: 'STOCK', search: 'kaos merah' })
    expect(forward.items.map((i) => i.skuId)).toEqual(reversed.items.map((i) => i.skuId))

    const merahOnly = await search(fx, { kind: 'STOCK', search: 'merah' })
    expect(merahOnly.items).toHaveLength(3)

    const noMatch = await search(fx, { kind: 'STOCK', search: 'kaos xyz' })
    expect(noMatch.items).toEqual([])
  })

  it('matches product code and SKU code, case insensitive', async () => {
    const fx = await setupTenant('sku-picker-code')
    await createProduct(fx.owner, { categoryId: fx.cat.id, code: 'KAOS', name: 'Kaos Polos', baseUomId: fx.pcs.id })

    const lower = await search(fx, { kind: 'STOCK', search: 'kaos' })
    const upper = await search(fx, { kind: 'STOCK', search: 'KAOS' })
    expect(lower.items.map((i) => i.skuId)).toEqual(upper.items.map((i) => i.skuId))
    expect(lower.items).toHaveLength(1)

    const skuCode = lower.items[0]!.skuCode
    const bySkuCode = await search(fx, { kind: 'STOCK', search: skuCode.toLowerCase() })
    expect(bySkuCode.items.map((i) => i.skuId)).toEqual([lower.items[0]!.skuId])
  })

  it('percent and underscore are literal', async () => {
    const fx = await setupTenant('sku-picker-like')
    await createProduct(fx.owner, {
      categoryId: fx.cat.id,
      code: 'SUSU',
      name: 'Susu 50% Lemak',
      baseUomId: fx.pcs.id,
    })
    await createProduct(fx.owner, { categoryId: fx.cat.id, code: 'TEH', name: 'Teh Manis', baseUomId: fx.pcs.id })

    expect((await search(fx, { kind: 'STOCK', search: '50%' })).items.map((i) => i.productName)).toEqual([
      'Susu 50% Lemak',
    ])
    expect((await search(fx, { kind: 'STOCK', search: '%' })).items.map((i) => i.productName)).toEqual([
      'Susu 50% Lemak',
    ])
    expect((await search(fx, { kind: 'STOCK', search: '_' })).items).toEqual([])
  })

  it('exact barcode finds its owner, even when the name does not match, and is returned as exactSkuId', async () => {
    const fx = await setupTenant('sku-picker-bc')
    const roti = await createProduct(fx.owner, { categoryId: fx.cat.id, code: 'ROTI', name: 'Roti', baseUomId: fx.pcs.id })
    const rotiSkuId = roti.skus[0]!.id
    const rotiUoms = await listSkuUoms(fx.owner, rotiSkuId)
    await addBarcode(fx.owner, { skuUomId: rotiUoms[0]!.id, barcode: '8991001000002' })

    const exact = await search(fx, { kind: 'STOCK', search: '8991001000002' })
    expect(exact.items.map((i) => i.skuId)).toContain(rotiSkuId)
    expect(exact.exactSkuId).toBe(rotiSkuId)

    const prefix = await search(fx, { kind: 'STOCK', search: '89910' })
    expect(prefix.items).toEqual([])
    expect(prefix.exactSkuId).toBeNull()

    const keju = await createProduct(fx.owner, { categoryId: fx.cat.id, code: 'KEJU', name: 'Keju', baseUomId: fx.pcs.id })
    const kejuSkuId = keju.skus[0]!.id
    const kejuUoms = await listSkuUoms(fx.owner, kejuSkuId)
    await addBarcode(fx.owner, { skuUomId: kejuUoms[0]!.id, barcode: 'Kaos-M-001' })

    const mixed = await search(fx, { kind: 'STOCK', search: 'kaos-m-001' })
    expect(mixed.items.map((i) => i.skuId)).toContain(kejuSkuId)
    expect(mixed.exactSkuId).toBe(kejuSkuId)
  })

  it('exact SKU code or barcode owner is ranked before alphabetical matches', async () => {
    const fx = await setupTenant('sku-picker-rank')
    const teh = await createProduct(fx.owner, {
      categoryId: fx.cat.id,
      code: 'ZQX',
      name: 'Teh Botol',
      baseUomId: fx.pcs.id,
    })
    const zSku = teh.skus[0]!.skuCode
    await createProduct(fx.owner, { categoryId: fx.cat.id, code: 'AAA', name: `Aaa ${zSku}`, baseUomId: fx.pcs.id })

    const byCode = await search(fx, { kind: 'STOCK', search: zSku })
    expect(byCode.items[0]!.skuId).toBe(teh.skus[0]!.id)
    expect(byCode.items[1]!.productName).toBe(`Aaa ${zSku}`)

    await createProduct(fx.owner, { categoryId: fx.cat.id, code: 'ARO', name: 'Aaa Roti', baseUomId: fx.pcs.id })
    const kue = await createProduct(fx.owner, {
      categoryId: fx.cat.id,
      code: 'ZKU',
      name: 'Zzz Kue',
      baseUomId: fx.pcs.id,
    })
    const kueUoms = await listSkuUoms(fx.owner, kue.skus[0]!.id)
    await addBarcode(fx.owner, { skuUomId: kueUoms[0]!.id, barcode: 'roti' })

    const byBarcode = await search(fx, { kind: 'STOCK', search: 'roti' })
    expect(byBarcode.items[0]!.productName).toBe('Zzz Kue')
    expect(byBarcode.items[1]!.productName).toBe('Aaa Roti')
  })

  it('pages of 50: hasMore and offset', async () => {
    const fx = await setupTenant('sku-picker-page')
    for (let i = 1; i <= 55; i += 1) {
      const n = String(i).padStart(3, '0')
      await createProduct(fx.owner, {
        categoryId: fx.cat.id,
        code: `I${n}`,
        name: `Item ${n}`,
        baseUomId: fx.pcs.id,
      })
    }

    const page0 = await search(fx, { kind: 'STOCK' })
    expect(page0.items).toHaveLength(SKU_PICKER_PAGE_SIZE)
    expect(page0.hasMore).toBe(true)

    const page1 = await search(fx, { kind: 'STOCK', offset: SKU_PICKER_PAGE_SIZE })
    expect(page1.items).toHaveLength(5)
    expect(page1.hasMore).toBe(false)
    expect(page1.items[0]!.productName).toBe('Item 051')

    const seen = new Set(page0.items.map((i) => i.skuId))
    for (const item of page1.items) {
      expect(seen.has(item.skuId)).toBe(false)
    }
  })

  it('kind filters', async () => {
    const fx = await setupTenant('sku-picker-kind')
    const gula = await createProduct(fx.owner, { categoryId: fx.cat.id, code: 'GULA', name: 'Gula', baseUomId: fx.pcs.id })
    const esTeh = await createProduct(fx.owner, {
      categoryId: fx.cat.id,
      code: 'ESTEH',
      name: 'Es Teh',
      productType: 'MENU_FNB',
      baseUomId: fx.pcs.id,
    })
    const kopi = await createProduct(fx.owner, {
      categoryId: fx.cat.id,
      code: 'KOPI',
      name: 'Kopi',
      productType: 'MENU_FNB',
      baseUomId: fx.pcs.id,
    })
    await saveRecipe(fx.owner, {
      menuSkuId: kopi.skus[0]!.id,
      items: [{ ingredientSkuId: gula.skus[0]!.id, qty: '1' }],
    })

    const stock = await search(fx, { kind: 'STOCK' })
    expect(stock.items.map((i) => i.productName)).toEqual(['Gula'])

    const menu = await search(fx, { kind: 'MENU' })
    expect(menu.items.map((i) => i.productName)).toEqual(['Es Teh', 'Kopi'])
    expect(menu.items.find((i) => i.productName === 'Kopi')!.hasDormantRecipe).toBe(true)
    expect(menu.items.find((i) => i.productName === 'Es Teh')!.hasDormantRecipe).toBe(false)

    const ing = await search(fx, { kind: 'INGREDIENT' })
    expect(ing.items.map((i) => i.productName)).toEqual(['Es Teh', 'Gula'])

    const ingExcl = await search(fx, { kind: 'INGREDIENT', excludeMenuSkuId: esTeh.skus[0]!.id })
    expect(ingExcl.items.map((i) => i.productName)).toEqual(['Gula'])
  })

  it('inactive SKU is hidden', async () => {
    const fx = await setupTenant('sku-picker-inact')
    const p = await createProduct(fx.owner, {
      categoryId: fx.cat.id,
      code: 'NON',
      name: 'Nonaktif',
      hasVariants: true,
      baseUomId: fx.pcs.id,
      attributes: [{ name: 'Size', values: ['S', 'M'] }],
    })
    const inactiveId = p.skus[0]!.id
    const activeId = p.skus[1]!.id
    await updateSku(fx.owner, { skuId: inactiveId, isActive: false })

    expect((await search(fx, { kind: 'STOCK' })).items.map((i) => i.skuId)).toEqual([activeId])
    const byIds = await withTenantReadOnly(fx.tenantId, (tx) =>
      getSkuPickerOptionsByIds(tx, fx.tenantId, [inactiveId, activeId]),
    )
    expect(byIds.map((i) => i.skuId)).toEqual([activeId])
  })

  it('by ids returns units and fields', async () => {
    const fx = await setupTenant('sku-picker-ids')
    const a = await createProduct(fx.owner, { categoryId: fx.cat.id, code: 'PRODA', name: 'Prod A', baseUomId: fx.pcs.id })
    const b = await createProduct(fx.owner, { categoryId: fx.cat.id, code: 'PRODB', name: 'Prod B', baseUomId: fx.pcs.id })
    const skuA = a.skus[0]!.id
    const skuB = b.skus[0]!.id

    const rows = await withTenantReadOnly(fx.tenantId, (tx) =>
      getSkuPickerOptionsByIds(tx, fx.tenantId, [skuA, skuB, skuA, randomUUID()]),
    )
    expect(rows).toHaveLength(2)
    for (const r of rows) {
      expect(r.uoms[0]!.isBase).toBe(true)
      expect(r.uoms[0]!.factor).toBe('1')
      expect(r.baseUomCode).toBe('pcs')
      expect(typeof r.taxable).toBe('boolean')
    }
    expect(await withTenantReadOnly(fx.tenantId, (tx) => getSkuPickerOptionsByIds(tx, fx.tenantId, []))).toEqual([])
  })

  it('tenant isolation', async () => {
    const fxA = await setupTenant('sku-picker-iso-a')
    const fxB = await setupTenant('sku-picker-iso-b')
    const prodA = await createProduct(fxA.owner, { categoryId: fxA.cat.id, code: 'BRS', name: 'Beras', baseUomId: fxA.pcs.id })
    const prodB = await createProduct(fxB.owner, { categoryId: fxB.cat.id, code: 'BRS', name: 'Beras', baseUomId: fxB.pcs.id })

    const resA = await search(fxA, { kind: 'STOCK', search: 'Beras' })
    expect(resA.items.map((i) => i.skuId)).toEqual([prodA.skus[0]!.id])

    const cross = await withTenantReadOnly(fxA.tenantId, (tx) =>
      getSkuPickerOptionsByIds(tx, fxA.tenantId, [prodB.skus[0]!.id]),
    )
    expect(cross).toEqual([])
  })

  it('searchIngredientOptions needs catalog.manage and returns ingredient candidates', async () => {
    const fx = await setupTenant('sku-picker-svc')
    const gula = await createProduct(fx.owner, {
      categoryId: fx.cat.id,
      code: 'GULA',
      name: 'Gula',
      baseUomId: fx.pcs.id,
    })
    const viewer: CatalogActor = { ...fx.owner, permissions: new Set(['catalog.view']) }
    await expect(searchIngredientOptions(viewer, {})).rejects.toThrow(/catalog\.manage/)

    const page = await searchIngredientOptions(fx.owner, { search: 'gul' })
    expect(page.items.map((i) => i.skuId)).toEqual([gula.skus[0]!.id])
    await expect(searchIngredientOptions(fx.owner, { excludeMenuSkuId: 'bukan-uuid' })).rejects.toThrow()
  })
})
