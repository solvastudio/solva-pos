import { sql } from 'drizzle-orm'
import { webcrypto } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator, normalizeQty, parseQty } from '~/lib/kernel'
import {
  __clearHasTransactionsPortForTests,
  addAttributeValue,
  addBarcode,
  addSkuUom,
  type CatalogActor,
  createCategory,
  createProduct,
  createUom,
  deleteCategory,
  deleteUom,
  listCategories,
  listPricesForSku,
  listProductVariants,
  listSkuUoms,
  registerHasTransactionsPort,
  removeAttributeValue,
  removeSkuUom,
  setPrice,
  setProductAvailability,
  updateProduct,
  updateSkuUom,
  updateUom,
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
import { AppError } from '~/server/error-classify'
import { uniqueSlug, withTestTenant } from './helpers/tenants'

const testIdGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: testIdGen.newId(), email: 'op-cat-prod@example.test' }

async function setupCatalogTenant(prefix: string) {
  const slug = uniqueSlug(prefix)
  const created = await createTenant(testOp, {
    name: `Tenant ${prefix}`,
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
  const le = await createLegalEntity(idActor, { name: 'PT Catalog', isPkp: false })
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
  const outletC = await createOutlet(idActor, {
    legalEntityId: le.id,
    code: 'OUTC',
    name: 'Outlet C',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'INCLUSIVE',
  })

  const owner: CatalogActor = {
    tenantId: created.tenantId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(['catalog.manage']),
    outletIds: null,
  }

  return { tenantId: created.tenantId, owner, outletA, outletB, outletC }
}

async function getTenantVersion(tenantId: string): Promise<number> {
  return withTestTenant(tenantId, async (tx) => {
    const res = await tx.execute(
      sql`SELECT version FROM tenant_sync WHERE tenant_id = ${tenantId}::uuid`,
    )
    return Number((res.rows[0] as { version: string | number }).version)
  })
}

async function listAuditActions(tenantId: string) {
  return withTestTenant(tenantId, async (tx) => {
    const res = await tx.execute(
      sql`SELECT action, entity_type, entity_id, outlet_id, after_data FROM audit_log WHERE tenant_id = ${tenantId}::uuid ORDER BY chain_seq ASC`,
    )
    return res.rows as Array<{
      action: string
      entity_type: string
      entity_id: string | null
      outlet_id: string | null
      after_data: Record<string, unknown> | null
    }>
  })
}

describe('catalog-products integration (products, variants, UOM/barcodes, permissions)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  it('creates Kopi Bubuk 200g across 3 outlets with excludeOutletIds=C in +1 version and single availability audit', async () => {
    const { tenantId, owner, outletA, outletB, outletC } = await setupCatalogTenant('catp1')
    const cat = await createCategory(owner, { name: 'Minuman' })
    const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces', allowFraction: false })

    const versionBefore = await getTenantVersion(tenantId)
    const created = await createProduct(owner, {
      categoryId: cat.id,
      code: 'KP-200',
      name: 'Kopi Bubuk 200g',
      productType: 'RETAIL',
      hasVariants: false,
      baseUomId: pcs.id,
      barcode: '899000111222',
      excludeOutletIds: [outletC.id],
    })
    const versionAfter = await getTenantVersion(tenantId)

    expect(versionAfter).toBe(versionBefore + 1)
    expect(created.skus).toHaveLength(1)
    expect(created.skus[0]!.isDefault).toBe(true)
    expect(created.skus[0]!.variantLabel).toBeNull()

    const skuUoms = await listSkuUoms(owner, created.skus[0]!.id)
    expect(skuUoms).toHaveLength(1)
    expect(skuUoms[0]!.isBase).toBe(true)
    expect(normalizeQty(parseQty(skuUoms[0]!.conversionFactor))).toBe('1')
    const barcodeRows = await withTestTenant(tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT barcode, is_primary FROM sku_uom_barcode WHERE tenant_id = ${tenantId}::uuid AND sku_uom_id = ${skuUoms[0]!.id}::uuid AND deleted_at IS NULL`,
      )
      return res.rows as Array<{ barcode: string; is_primary: boolean }>
    })
    expect(barcodeRows).toEqual([{ barcode: '899000111222', is_primary: true }])

    const availByOutlet = new Map(created.availability.map((a) => [a.outletId, a.status]))
    expect(availByOutlet.get(outletA.id)).toBe('AVAILABLE')
    expect(availByOutlet.get(outletB.id)).toBe('AVAILABLE')
    expect(availByOutlet.get(outletC.id)).toBe('UNAVAILABLE')

    const audits = await listAuditActions(tenantId)
    const productAudits = audits.filter((a) => a.entity_type === 'product')
    expect(productAudits).toHaveLength(1)
    expect(productAudits[0]!.action).toBe('product.created')

    const availAudits = audits.filter((a) => a.action === 'availability.changed')
    expect(availAudits).toHaveLength(1)
    expect(availAudits[0]!.outlet_id).toBe(outletC.id)
    expect(availAudits[0]!.after_data).toEqual({
      productId: created.product.id,
      skuId: null,
      status: 'UNAVAILABLE',
    })
  })

  it('generates Kaos 3x2 variants, adds XL (+2 SKUs), removes Hitam conditionally on HasTransactionsPort, and enforces 3/100 limits', async () => {
    const { tenantId, owner } = await setupCatalogTenant('catv1')
    const cat = await createCategory(owner, { name: 'Pakaian' })
    const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })

    // Limit check: >3 attributes rejected
    await expect(
      createProduct(owner, {
        categoryId: cat.id,
        code: 'MAX4',
        name: 'Too Many Attrs',
        hasVariants: true,
        baseUomId: pcs.id,
        attributes: [
          { name: 'A1', values: ['1'] },
          { name: 'A2', values: ['2'] },
          { name: 'A3', values: ['3'] },
          { name: 'A4', values: ['4'] },
        ],
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })

    // Limit check: >100 SKU combinations rejected (11 x 10 = 110)
    await expect(
      createProduct(owner, {
        categoryId: cat.id,
        code: 'MAX110',
        name: 'Too Many SKUs',
        hasVariants: true,
        baseUomId: pcs.id,
        attributes: [
          { name: 'Size', values: Array.from({ length: 11 }, (_, i) => `S${i}`) },
          { name: 'Color', values: Array.from({ length: 10 }, (_, i) => `C${i}`) },
        ],
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })

    // Valid Kaos 3 x 2 = 6 SKUs
    const kaos = await createProduct(owner, {
      categoryId: cat.id,
      code: 'KAOS',
      name: 'Kaos Polos',
      hasVariants: true,
      baseUomId: pcs.id,
      attributes: [
        { name: 'Size', values: ['S', 'M', 'L'] },
        { name: 'Warna', values: ['Merah', 'Hitam'] },
      ],
    })
    expect(kaos.skus).toHaveLength(6)
    expect(kaos.skus.every((s) => !s.isDefault)).toBe(true)

    const sizeAttr = kaos.attributes.find((a) => a.attribute.name === 'Size')!
    const warnaAttr = kaos.attributes.find((a) => a.attribute.name === 'Warna')!
    const hitamVal = warnaAttr.values.find((v) => v.value === 'Hitam')!

    // Add XL -> only 2 new SKUs
    const addXl = await addAttributeValue(owner, {
      productId: kaos.product.id,
      attributeId: sizeAttr.attribute.id,
      value: 'XL',
    })
    expect(addXl.createdSkus).toHaveLength(2)
    expect(addXl.createdSkus.map((s) => s.variantLabel)).toEqual(['XL / Merah', 'XL / Hitam'])

    const afterAdd = await listProductVariants(owner, kaos.product.id)
    expect(afterAdd.skus).toHaveLength(8)
    const newSkuIds = addXl.createdSkus.map((s) => s.id)
    // Each new SKU links one value per attribute (Size + Warna).
    expect(afterAdd.links.filter((l) => newSkuIds.includes(l.skuId))).toHaveLength(4)
    const newBaseUomCount = await withTestTenant(tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT count(*)::int AS cnt FROM sku_uom WHERE tenant_id = ${tenantId}::uuid AND sku_id = ANY(ARRAY[${newSkuIds[0]!}::uuid, ${newSkuIds[1]!}::uuid]) AND is_base = true AND deleted_at IS NULL`,
      )
      return (res.rows[0] as { cnt: number }).cnt
    })
    expect(newBaseUomCount).toBe(2)

    // Remove Hitam when HasTransactionsPort returns false -> tombstones 4 SKUs cleanly
    const removed = await removeAttributeValue(owner, {
      productId: kaos.product.id,
      attributeValueId: hitamVal.id,
    })
    expect(removed.removedSkuIds).toHaveLength(4)

    const afterRemove = await listProductVariants(owner, kaos.product.id)
    expect(afterRemove.skus).toHaveLength(4)

    // Block removing a value when HasTransactionsPort reports true for an affected SKU
    const smallVal = sizeAttr.values.find((v) => v.value === 'S')!
    const affectedSmallLink = afterRemove.links.find((l) => l.attributeValueId === smallVal.id)!
    __clearHasTransactionsPortForTests()
    registerHasTransactionsPort({
      hasTransactions: async (id) => id === affectedSmallLink.skuId,
      hasTransactionsMany: async (ids) => new Set(ids.filter((id) => id === affectedSmallLink.skuId)),
    })

    await expect(
      removeAttributeValue(owner, {
        productId: kaos.product.id,
        attributeValueId: smallVal.id,
      }),
    ).rejects.toThrow(/admin\.catalog\.variantInUse/)
    const stillFour = await listProductVariants(owner, kaos.product.id)
    expect(stillFour.skus).toHaveLength(4)
  })

  it('enforces UOM conversion factor rules, unique barcodes, baseUomId immutability when transacted, category depth, and manager scope', async () => {
    const { owner, outletA, outletB } = await setupCatalogTenant('catu1')
    const catL1 = await createCategory(owner, { name: 'Minuman' })
    const catL2 = await createCategory(owner, { name: 'Kopi', parentId: catL1.id })

    // Depth 3 rejected
    await expect(
      createCategory(owner, { name: 'Arabika', parentId: catL2.id }),
    ).rejects.toThrow(/admin\.catalog\.categoryMaxDepth/)

    const categories = await listCategories(owner)
    expect(categories).toHaveLength(2)
    await expect(deleteCategory(owner, catL1.id)).rejects.toThrow(/admin\.catalog\.categoryHasChildren/)

    const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
    const dus = await createUom(owner, { code: 'dus', name: 'Dus' })
    const box = await createUom(owner, { code: 'box', name: 'Box' })

    // An empty or missing UOM name falls back to the code
    const kg = await createUom(owner, { code: 'kg', name: '  ' })
    expect(kg.name).toBe('kg')
    const ml = await createUom(owner, { code: 'ml' })
    expect(ml.name).toBe('ml')
    expect((await updateUom(owner, { id: box.id, name: '' })).name).toBe('box')

    const prod1 = await createProduct(owner, {
      categoryId: catL2.id,
      code: 'P-1',
      name: 'Teh Botol',
      baseUomId: pcs.id,
    })
    const sku1 = prod1.skus[0]!

    const prod2 = await createProduct(owner, {
      categoryId: catL2.id,
      code: 'P-2',
      name: 'Air Mineral',
      baseUomId: pcs.id,
    })
    const sku2 = prod2.skus[0]!

    // Add UOM dus factor 12 + barcode
    const dusUom = await addSkuUom(owner, {
      skuId: sku1.id,
      uomId: dus.id,
      conversionFactor: '12',
    })
    expect(normalizeQty(parseQty(dusUom.conversionFactor))).toBe('12')
    await addBarcode(owner, { skuUomId: dusUom.id, barcode: '899123456' })

    // Duplicate barcode rejected across SKUs
    const sku2Dus = await addSkuUom(owner, {
      skuId: sku2.id,
      uomId: dus.id,
      conversionFactor: '24',
    })
    await expect(
      addBarcode(owner, { skuUomId: sku2Dus.id, barcode: '899123456' }),
    ).rejects.toThrow(/admin\.catalog\.barcodeTakenBy/)
    await removeSkuUom(owner, sku2Dus.id)

    // Invalid conversion factors rejected
    await expect(
      addSkuUom(owner, { skuId: sku2.id, uomId: dus.id, conversionFactor: '0' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    await expect(
      addSkuUom(owner, { skuId: sku2.id, uomId: dus.id, conversionFactor: '1.12345' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })

    // Cannot remove base UOM
    const sku1Uoms = await listSkuUoms(owner, sku1.id)
    const baseSku1Uom = sku1Uoms.find((u) => u.isBase)!
    await expect(removeSkuUom(owner, baseSku1Uom.id)).rejects.toThrow(
      /admin\.catalog\.cannotRemoveBaseUom/,
    )

    // Removing non-base UOM tombstones both sku_uom and its price entries (and cascades barcodes)
    await setPrice(owner, { skuId: sku1.id, uomId: dus.id, price: 48000 })
    await removeSkuUom(owner, dusUom.id)
    expect(await listSkuUoms(owner, sku1.id)).toHaveLength(1)

    // Re-attaching dus with same barcode works after cascade tombstone
    const revivedDus = await addSkuUom(owner, {
      skuId: sku1.id,
      uomId: dus.id,
      conversionFactor: '12',
    })
    await addBarcode(owner, { skuUomId: revivedDus.id, barcode: '899123456' })
    await updateSkuUom(owner, { id: revivedDus.id, conversionFactor: '12.5000' })
    const refreshed = await listSkuUoms(owner, sku1.id)
    expect(normalizeQty(parseQty(refreshed.find((u) => u.id === revivedDus.id)!.conversionFactor))).toBe('12.5')

    // baseUomId change allowed while hasTransactions === false
    await updateProduct(owner, { id: prod2.product.id, baseUomId: box.id })
    const sku2Uoms = await listSkuUoms(owner, sku2.id)
    expect(sku2Uoms[0]!.uomId).toBe(box.id)

    // baseUomId change blocked when hasTransactions === true
    __clearHasTransactionsPortForTests()
    registerHasTransactionsPort({
      hasTransactions: async (id) => id === prod1.product.id,
      hasTransactionsMany: async (ids) => new Set(ids.filter((id) => id === prod1.product.id)),
    })
    await expect(
      updateProduct(owner, { id: prod1.product.id, baseUomId: box.id }),
    ).rejects.toThrow(/admin\.catalog\.baseUomImmutableWithTransactions/)

    // A referenced UOM cannot be deleted until no product uses it
    await expect(deleteUom(owner, box.id)).rejects.toThrow(/admin\.catalog\.uomInUse/)
    await updateProduct(owner, { id: prod2.product.id, baseUomId: pcs.id })
    await deleteUom(owner, box.id)

    // Manager scoped to Outlet A may manage tenant-wide master data but cannot mutate Outlet B availability
    const managerA: CatalogActor = {
      tenantId: owner.tenantId,
      appUserId: owner.appUserId,
      permissions: new Set(['catalog.manage']),
      outletIds: [outletA.id],
    }

    const mgrCategory = await createCategory(managerA, { name: 'Scoped Manager Category' })
    expect(mgrCategory.name).toBe('Scoped Manager Category')
    const mgrProduct = await createProduct(managerA, {
      categoryId: catL2.id,
      code: 'MGR-OK',
      name: 'Scoped Manager Product',
      baseUomId: pcs.id,
    })
    expect(mgrProduct.product.code).toBe('MGR-OK')

    // Deactivating a product is audited as product.updated
    await updateProduct(managerA, { id: mgrProduct.product.id, isActive: false })
    const productUpdateAudits = (await listAuditActions(owner.tenantId)).filter(
      (a) => a.action === 'product.updated' && a.entity_id === mgrProduct.product.id,
    )
    expect(productUpdateAudits).toHaveLength(1)
    expect(productUpdateAudits[0]?.after_data).toEqual({ isActive: false })

    // A view-only actor can read but not write; an actor without catalog permissions cannot read
    const viewer: CatalogActor = { ...managerA, permissions: new Set(['catalog.view']) }
    expect((await listCategories(viewer)).length).toBeGreaterThan(0)
    await expect(createCategory(viewer, { name: 'Viewer Blocked' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    const nobody: CatalogActor = { ...managerA, permissions: new Set<string>() }
    await expect(listCategories(nobody)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      setProductAvailability(managerA, {
        outletId: outletB.id,
        productId: prod1.product.id,
        status: 'UNAVAILABLE',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    const updatedAvail = await setProductAvailability(managerA, {
      outletId: outletA.id,
      productId: prod1.product.id,
      status: 'UNAVAILABLE',
      reasonText: 'Out of stock at Outlet A',
    })
    expect(updatedAvail.status).toBe('UNAVAILABLE')

    // Ensure AppError class intact
    expect(new AppError('FORBIDDEN', 'test').code).toBe('FORBIDDEN')
  })

  it('updates UOM factor and proportional prices in one version + one audit batch (BR-UOM-006)', async () => {
    const { tenantId, owner, outletA } = await setupCatalogTenant('uomf')
    const cat = await createCategory(owner, { name: 'Minuman' })
    const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
    const dus = await createUom(owner, { code: 'dus', name: 'Dus' })

    const prod = await createProduct(owner, {
      categoryId: cat.id,
      code: 'TEH-24',
      name: 'Teh Botol',
      baseUomId: pcs.id,
    })
    const skuId = prod.skus[0]!.id
    const baseSu = (await listSkuUoms(owner, skuId)).find((u) => u.isBase)!
    const dusSu = await addSkuUom(owner, { skuId, uomId: dus.id, conversionFactor: '24' })
    await setPrice(owner, { skuId, uomId: dus.id, outletId: null, price: 110000 })
    await setPrice(owner, { skuId, uomId: dus.id, outletId: outletA.id, price: 120000 })

    const vBefore = await getTenantVersion(tenantId)
    const updatedSu = await updateSkuUom(owner, {
      id: dusSu.id,
      conversionFactor: '12',
      priceUpdates: [
        { outletId: null, price: 55000 },
        { outletId: outletA.id, price: 60000 },
      ],
    })
    expect(Number(updatedSu.conversionFactor)).toBe(12)
    expect(await getTenantVersion(tenantId)).toBe(vBefore + 1)

    const pricesAfter = await listPricesForSku(owner, skuId)
    expect(pricesAfter.find((p) => p.uomId === dus.id && p.outletId === null)?.price).toBe(55000)
    expect(pricesAfter.find((p) => p.uomId === dus.id && p.outletId === outletA.id)?.price).toBe(
      60000,
    )

    const versionsAndBatches = await withTestTenant(tenantId, async (tx) => {
      const suVer = await tx.execute(
        sql`SELECT version FROM sku_uom WHERE tenant_id = ${tenantId}::uuid AND id = ${dusSu.id}::uuid`,
      )
      const peVer = await tx.execute(
        sql`SELECT version FROM price_entry WHERE tenant_id = ${tenantId}::uuid AND sku_id = ${skuId}::uuid AND uom_id = ${dus.id}::uuid`,
      )
      const audits = await tx.execute(
        sql`SELECT action, batch_id FROM audit_log WHERE tenant_id = ${tenantId}::uuid AND batch_id IS NOT NULL ORDER BY chain_seq DESC LIMIT 3`,
      )
      return {
        suVer: Number((suVer.rows[0] as { version: string | number }).version),
        peVers: peVer.rows.map((r) => Number((r as { version: string | number }).version)),
        audits: audits.rows as Array<{ action: string; batch_id: string }>,
      }
    })
    expect(versionsAndBatches.suVer).toBe(vBefore + 1)
    expect(versionsAndBatches.peVers).toEqual([vBefore + 1, vBefore + 1])
    expect(versionsAndBatches.audits.map((a) => a.action).sort()).toEqual([
      'price.changed',
      'price.changed',
      'sku_uom.updated',
    ])
    expect(new Set(versionsAndBatches.audits.map((a) => a.batch_id)).size).toBe(1)

    // Scoped actor cannot mutate tenant-wide default price via priceUpdates
    const scopedManager: CatalogActor = { ...owner, outletIds: [outletA.id] }
    await expect(
      updateSkuUom(scopedManager, {
        id: dusSu.id,
        conversionFactor: '10',
        priceUpdates: [{ outletId: null, price: 46000 }],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Base UOM conversion factor must stay 1
    await expect(
      updateSkuUom(owner, { id: baseSu.id, conversionFactor: '2' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  })

  it('enforces isSellable rules, forces MENU_FNB to sellable, and audits isSellable changes', async () => {
    const { tenantId, owner } = await setupCatalogTenant('catsell')
    const cat = await createCategory(owner, { name: 'Ingredients' })
    const gr = await createUom(owner, { code: 'gr', name: 'Gram' })

    // 1. Create RETAIL product with isSellable: false -> stored cleanly
    const ing = await createProduct(owner, {
      categoryId: cat.id,
      code: 'GULA',
      name: 'Gula Merah',
      productType: 'RETAIL',
      baseUomId: gr.id,
      isSellable: false,
    })
    expect(ing.product.isSellable).toBe(false)

    // 2. Reject create/update of MENU_FNB with isSellable: false
    await expect(
      createProduct(owner, {
        categoryId: cat.id,
        code: 'LATTE',
        name: 'Latte',
        productType: 'MENU_FNB',
        baseUomId: gr.id,
        isSellable: false,
      }),
    ).rejects.toThrow('admin.catalog.sellableRetailOnly')

    const menu = await createProduct(owner, {
      categoryId: cat.id,
      code: 'KOPI',
      name: 'Kopi Hitam',
      productType: 'MENU_FNB',
      baseUomId: gr.id,
    })
    await expect(
      updateProduct(owner, { id: menu.product.id, isSellable: false }),
    ).rejects.toThrow('admin.catalog.sellableRetailOnly')

    // 3. Flip RETAIL isSellable false -> true and verify audit diff contains isSellable
    const toggled = await updateProduct(owner, { id: ing.product.id, isSellable: true })
    expect(toggled.isSellable).toBe(true)

    const auditRow = await withTestTenant(tenantId, async (tx) => {
      const res = await tx.execute(sql`
        SELECT before_data, after_data
        FROM audit_log
        WHERE tenant_id = ${tenantId}::uuid
          AND entity_type = 'product'
          AND entity_id = ${ing.product.id}::uuid
          AND action = 'product.updated'
        ORDER BY chain_seq DESC
        LIMIT 1
      `)
      return res.rows[0] as
        | {
            before_data: Record<string, unknown> | null
            after_data: Record<string, unknown> | null
          }
        | undefined
    })
    expect(auditRow?.before_data?.isSellable).toBe(false)
    expect(auditRow?.after_data?.isSellable).toBe(true)

    // 4. Flip RETAIL back to false, then convert to MENU_FNB -> forces isSellable = true
    await updateProduct(owner, { id: ing.product.id, isSellable: false })
    const converted = await updateProduct(owner, {
      id: ing.product.id,
      productType: 'MENU_FNB',
    })
    expect(converted.productType).toBe('MENU_FNB')
    expect(converted.isSellable).toBe(true)
  })
})
