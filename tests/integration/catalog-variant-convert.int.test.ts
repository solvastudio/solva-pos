import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator, toMoney } from '~/lib/kernel'
import {
  addSkuUom,
  convertToSingle,
  convertToVariants,
  createCategory,
  createProduct,
  createUom,
  listEffectiveVisibleSkusForOutlet,
  listSkuUoms,
  previewAvailabilityImport,
  previewConvertToSingle,
  registerSkuStockReaderPort,
  saveAvailabilityAcrossOutlets,
  setPricesAcrossOutlets,
  setSkuOverride,
  updateProduct,
  updateSku,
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
import { listNonZeroStockBySkus } from '~/modules/inventory/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { uniqueSlug, withTestTenant } from './helpers/tenants'

const testIdGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: testIdGen.newId(), email: 'op-var-conv@example.test' }

async function setupCatalogTenant(prefix: string) {
  __clearTenantCacheForTests()
  __clearDeviceAuthCacheForTests()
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
    code: 'OUTA',
    name: 'Outlet A',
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
  const cat = await createCategory(owner, { name: 'Pakaian' })
  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  const dus = await createUom(owner, { code: 'dus', name: 'Dus' })
  return { tenantId: created.tenantId, owner, outlet, cat, pcs, dus }
}

describe('catalog convertToVariants (BR-CAT-028)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  it('converts a single-SKU product to variants in one version, preserving old SKU & copying units/prices', async () => {
    const { tenantId, owner, outlet, cat, pcs, dus } = await setupCatalogTenant('conv2v')

    const created = await createProduct(owner, {
      categoryId: cat.id,
      code: 'KAOS',
      name: 'Kaos Polos',
      baseUomId: pcs.id,
      hasVariants: false,
      barcode: '8991001000002',
    })
    const oldSkuId = created.skus[0]!.id
    await addSkuUom(owner, { skuId: oldSkuId, uomId: dus.id, conversionFactor: '12' })
    await setPricesAcrossOutlets(owner, {
      entries: [
        { skuId: oldSkuId, uomId: pcs.id, outletId: null, price: toMoney(50000) },
        { skuId: oldSkuId, uomId: pcs.id, outletId: outlet.id, price: toMoney(55000) },
      ],
    })

    // 1. Convert succeeds
    const conv = await convertToVariants(owner, {
      productId: created.product.id,
      attributes: [
        { name: 'Ukuran', values: ['S', 'M'] },
        { name: 'Warna', values: ['Merah'] },
      ],
      existingSkuValueIndexes: [0, 0],
    })

    expect(conv.createdSkuIds).toHaveLength(1)
    const newSkuId = conv.createdSkuIds[0]!

    const check = await withTestTenant(tenantId, async (tx) => {
      const pRes = await tx.execute(
        sql`SELECT has_variants, version FROM product WHERE tenant_id = ${tenantId}::uuid AND id = ${created.product.id}::uuid`,
      )
      const skusRes = await tx.execute(
        sql`SELECT id, sku_code, variant_label, is_default, version FROM sku WHERE tenant_id = ${tenantId}::uuid AND product_id = ${created.product.id}::uuid AND deleted_at IS NULL ORDER BY sort_order ASC`,
      )
      const barcodesRes = await tx.execute(
        sql`SELECT su.sku_id, b.barcode FROM sku_uom_barcode b JOIN sku_uom su ON su.tenant_id = b.tenant_id AND su.id = b.sku_uom_id WHERE b.tenant_id = ${tenantId}::uuid AND b.deleted_at IS NULL AND su.sku_id = ANY(ARRAY[${oldSkuId}::uuid, ${newSkuId}::uuid])`,
      )
      const pricesRes = await tx.execute(
        sql`SELECT outlet_id, price, version FROM price_entry WHERE tenant_id = ${tenantId}::uuid AND sku_id = ${newSkuId}::uuid AND deleted_at IS NULL`,
      )
      const auditsRes = await tx.execute(
        sql`SELECT action, after_data FROM audit_log WHERE tenant_id = ${tenantId}::uuid AND root_entity_id = ${created.product.id}::uuid OR (entity_type = 'product' AND entity_id = ${created.product.id}::uuid)`,
      )
      return {
        prod: pRes.rows[0] as { has_variants: boolean; version: number },
        skus: skusRes.rows as Array<{
          id: string
          sku_code: string
          variant_label: string | null
          is_default: boolean
          version: number
        }>,
        barcodes: barcodesRes.rows as Array<{ sku_id: string; barcode: string }>,
        prices: pricesRes.rows as Array<{ outlet_id: string | null; price: number; version: number }>,
        audits: auditsRes.rows as Array<{ action: string; after_data: Record<string, unknown> | null }>,
      }
    })

    expect(check.prod.has_variants).toBe(true)
    expect(Number(check.prod.version)).toBe(conv.version)

    const oldRow = check.skus.find((s) => s.id === oldSkuId)!
    expect(oldRow).toMatchObject({ sku_code: 'KAOS', variant_label: 'S / Merah', is_default: false })
    expect(Number(oldRow.version)).toBe(conv.version)

    const newRow = check.skus.find((s) => s.id === newSkuId)!
    expect(newRow).toMatchObject({ sku_code: 'KAOS-M-MER', variant_label: 'M / Merah' })
    expect(Number(newRow.version)).toBe(conv.version)

    const newUoms = await listSkuUoms(owner, newSkuId)
    expect(newUoms).toHaveLength(2)
    expect(newUoms.some((u) => u.isBase && u.uomId === pcs.id)).toBe(true)
    expect(newUoms.some((u) => !u.isBase && u.uomId === dus.id)).toBe(true)
    expect(newUoms.every((u) => u.version === conv.version)).toBe(true)

    expect(check.barcodes).toEqual([{ sku_id: oldSkuId, barcode: '8991001000002' }])
    expect(check.prices).toHaveLength(2)
    expect(check.prices.every((p) => Number(p.version) === conv.version)).toBe(true)
    expect(check.prices.find((p) => p.outlet_id === null)?.price).toBe(50000)
    expect(check.prices.find((p) => p.outlet_id === outlet.id)?.price).toBe(55000)

    expect(check.audits.some((a) => a.action === 'product.updated')).toBe(true)
    expect(check.audits.some((a) => a.action === 'sku.created')).toBe(true)
    expect(
      check.audits.some(
        (a) => a.action === 'price.changed' && a.after_data?.source === 'variant_conversion',
      ),
    ).toBe(true)

    // 2. Calling again fails with alreadyHasVariants
    await expect(
      convertToVariants(owner, {
        productId: created.product.id,
        attributes: [{ name: 'A', values: ['1', '2'] }],
        existingSkuValueIndexes: [0],
      }),
    ).rejects.toThrow(/admin\.catalog\.alreadyHasVariants/)

    // Prepare a second single-SKU product for validation checks
    const p2 = await createProduct(owner, {
      categoryId: cat.id,
      code: 'TEH',
      name: 'Teh Tarik',
      baseUomId: pcs.id,
    })

    // 3. Invalid value index mapping rejected
    await expect(
      convertToVariants(owner, {
        productId: p2.product.id,
        attributes: [{ name: 'Ukuran', values: ['S', 'M'] }],
        existingSkuValueIndexes: [5],
      }),
    ).rejects.toThrow(/admin\.catalog\.convertInvalidMapping/)

    // 4. >100 SKU limit rejected
    await expect(
      convertToVariants(owner, {
        productId: p2.product.id,
        attributes: [
          { name: 'A1', values: Array.from({ length: 11 }, (_, i) => `A${i}`) },
          { name: 'A2', values: Array.from({ length: 10 }, (_, i) => `B${i}`) },
        ],
        existingSkuValueIndexes: [0, 0],
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  })
})

describe('convertToSingle (BR-CAT-029)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  async function setupSingleTest(prefix: string) {
    __clearTenantCacheForTests()
    __clearDeviceAuthCacheForTests()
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
      code: 'PST',
      name: 'Outlet Pusat',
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
    const cat = await createCategory(owner, { name: 'Pakaian' })
    const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
    const prod = await createProduct(owner, {
      categoryId: cat.id,
      code: 'KAOS',
      name: 'Kaos Polos',
      baseUomId: pcs.id,
      hasVariants: true,
      attributes: [{ name: 'Ukuran', values: ['S', 'M'] }],
    })
    const skuS = prod.skus.find((s) => s.skuCode === 'KAOS-S')!
    const skuM = prod.skus.find((s) => s.skuCode === 'KAOS-M')!
    await setSkuOverride(owner, {
      outletId: outlet.id,
      productId: prod.product.id,
      skuId: skuS.id,
      status: 'UNAVAILABLE',
    })
    return { tenantId: created.tenantId, owner, outlet, product: prod.product, skuS, skuM }
  }

  it('blocks when >1 active SKU, warns about inactive stock, folds overrides, and rejects future SKU overrides', async () => {
    const { tenantId, owner, outlet, product, skuS, skuM } = await setupSingleTest('conv2s')

    // 1. Blocked with 2 active SKUs (EC-147)
    const blocked = await previewConvertToSingle(owner, { productId: product.id })
    expect(blocked.canConvert).toBe(false)
    expect(blocked.blockReason).toBe('ACTIVE_SKU_COUNT')
    expect(blocked.activeSkuCount).toBe(2)

    await expect(convertToSingle(owner, { productId: product.id })).rejects.toThrow(
      /admin\.catalog\.convertNeedsOneActiveSkuShort/,
    )

    // Deactivate KAOS-M so only KAOS-S remains active
    await updateSku(owner, { skuId: skuM.id, isActive: false })

    // 3. Stock warning for inactive SKU via port (EC-148)
    registerSkuStockReaderPort({
      listNonZeroStock: async () => [{ skuId: skuM.id, outletId: outlet.id, qty: '5.0000' }],
    })
    let okPreview: Awaited<ReturnType<typeof previewConvertToSingle>>
    try {
      okPreview = await previewConvertToSingle(owner, { productId: product.id })
    } finally {
      registerSkuStockReaderPort({ listNonZeroStock: listNonZeroStockBySkus })
    }
    expect(okPreview.canConvert).toBe(true)
    expect(okPreview.blockReason).toBeNull()
    expect(okPreview.newProductCode).toBe('KAOS-S')
    expect(okPreview.foldedOverrideCount).toBe(1)
    expect(okPreview.stockWarnings).toEqual([{ skuCode: 'KAOS-M', outletCode: 'PST', qty: '5.0000' }])

    // 2. Convert succeeds in one version and folds overrides
    const conv = await convertToSingle(owner, { productId: product.id })

    const dbState = await withTestTenant(tenantId, async (tx) => {
      const pRes = await tx.execute(
        sql`SELECT code, has_variants, version FROM product WHERE tenant_id = ${tenantId}::uuid AND id = ${product.id}::uuid`,
      )
      const skuRes = await tx.execute(
        sql`SELECT id, sku_code, variant_label, is_default, is_active, deleted_at, version FROM sku WHERE tenant_id = ${tenantId}::uuid AND product_id = ${product.id}::uuid ORDER BY sort_order ASC`,
      )
      const attrRes = await tx.execute(
        sql`SELECT deleted_at FROM product_attribute WHERE tenant_id = ${tenantId}::uuid AND product_id = ${product.id}::uuid`,
      )
      const valRes = await tx.execute(
        sql`SELECT av.deleted_at FROM attribute_value av JOIN product_attribute pa ON pa.tenant_id = av.tenant_id AND pa.id = av.attribute_id WHERE av.tenant_id = ${tenantId}::uuid AND pa.product_id = ${product.id}::uuid`,
      )
      const linkRes = await tx.execute(
        sql`SELECT sav.deleted_at FROM sku_attribute_value sav JOIN sku s ON s.tenant_id = sav.tenant_id AND s.id = sav.sku_id WHERE sav.tenant_id = ${tenantId}::uuid AND s.product_id = ${product.id}::uuid`,
      )
      const availRes = await tx.execute(
        sql`SELECT sku_id, status, deleted_at, version FROM item_outlet_availability WHERE tenant_id = ${tenantId}::uuid AND product_id = ${product.id}::uuid`,
      )
      return {
        prod: pRes.rows[0] as { code: string; has_variants: boolean; version: number },
        skus: skuRes.rows as Array<{
          id: string
          sku_code: string
          variant_label: string | null
          is_default: boolean
          is_active: boolean
          deleted_at: string | null
          version: number
        }>,
        attrs: attrRes.rows as Array<{ deleted_at: string | null }>,
        vals: valRes.rows as Array<{ deleted_at: string | null }>,
        links: linkRes.rows as Array<{ deleted_at: string | null }>,
        avail: availRes.rows as Array<{
          sku_id: string | null
          status: string
          deleted_at: string | null
          version: number
        }>,
      }
    })

    expect(dbState.prod).toMatchObject({ code: 'KAOS-S', has_variants: false })
    expect(Number(dbState.prod.version)).toBe(conv.version)

    const sAfter = dbState.skus.find((s) => s.id === skuS.id)!
    const mAfter = dbState.skus.find((s) => s.id === skuM.id)!
    expect(sAfter).toMatchObject({
      sku_code: 'KAOS-S',
      variant_label: null,
      is_default: true,
      is_active: true,
      deleted_at: null,
    })
    expect(Number(sAfter.version)).toBe(conv.version)
    expect(mAfter.deleted_at).toBeNull()
    expect(mAfter.is_active).toBe(false)
    expect(mAfter.variant_label).toBe('M')

    expect(dbState.attrs.length).toBeGreaterThan(0)
    expect(dbState.attrs.every((r) => r.deleted_at !== null)).toBe(true)
    expect(dbState.vals.every((r) => r.deleted_at !== null)).toBe(true)
    expect(dbState.links.every((r) => r.deleted_at !== null)).toBe(true)

    const prodAvail = dbState.avail.find((a) => a.sku_id === null && a.deleted_at === null)
    const skuAvail = dbState.avail.find((a) => a.sku_id === skuS.id)
    expect(prodAvail?.status).toBe('UNAVAILABLE')
    expect(Number(prodAvail?.version)).toBe(conv.version)
    expect(skuAvail?.deleted_at).not.toBeNull()
    expect(Number(skuAvail?.version)).toBe(conv.version)

    // Effective POS visibility stays unavailable
    expect(await listEffectiveVisibleSkusForOutlet(owner, outlet.id, product.id)).toHaveLength(0)

    // 4. Reject SKU override on non-variant product (single + bulk)
    await expect(
      setSkuOverride(owner, {
        outletId: outlet.id,
        productId: product.id,
        skuId: skuS.id,
        status: 'AVAILABLE',
      }),
    ).rejects.toThrow(/admin\.catalog\.skuOverrideNeedsVariants/)

    await expect(
      saveAvailabilityAcrossOutlets(owner, {
        updates: [{ outletId: outlet.id, productId: product.id, skuId: skuS.id, status: 'AVAILABLE' }],
        clears: [],
      }),
    ).rejects.toThrow(/admin\.catalog\.skuOverrideNeedsVariants/)

    // 5. Availability CSV for a non-variant product updates the product row (no SKU override created)
    const availImport = await previewAvailabilityImport(
      owner,
      [`sku_code,${outlet.name}`, 'KAOS-S,AVAILABLE'].join('\n'),
      'avail-single-ok.csv',
    )
    expect(availImport.valid).toBe(true)
    expect(availImport.summary.item_outlet_availability).toMatchObject({ update: 1 })
  })

  it('renames only the default SKU when the code of a converted product changes', async () => {
    const { tenantId, owner, product, skuS, skuM } = await setupSingleTest('conv2sren')
    await updateSku(owner, { skuId: skuM.id, isActive: false })
    await convertToSingle(owner, { productId: product.id })

    // The inactive KAOS-M must keep its code; renaming it too would collide on the unique SKU code.
    await updateProduct(owner, { id: product.id, code: 'BAJU' })

    const codes = await withTestTenant(tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT id, sku_code FROM sku WHERE tenant_id = ${tenantId}::uuid AND product_id = ${product.id}::uuid`,
      )
      return new Map((res.rows as Array<{ id: string; sku_code: string }>).map((r) => [r.id, r.sku_code]))
    })
    expect(codes.get(skuS.id)).toBe('BAJU')
    expect(codes.get(skuM.id)).toBe('KAOS-M')
  })
})
