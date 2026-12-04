import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import {
  createCategory,
  createProduct,
  createUom,
  previewProductCodeChange,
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

const testOp = { platformUserId: testIdGen.newId(), email: 'op-code-rename@example.test' }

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
  await createOutlet(idActor, {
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
  const cat = await createCategory(owner, { name: 'Umum' })
  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  return { tenantId: created.tenantId, owner, cat, pcs }
}

describe('catalog code & SKU code synchronization (BR-CAT-023..024)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  it('syncs default SKU code, supports variant prefix rename with preview, blocks single-SKU edit, and distinguishes code collisions', async () => {
    const { tenantId, owner, cat, pcs } = await setupCatalogTenant('cdren')

    // 1. Single-SKU product: updating product code updates default SKU code in same version + writes SKU audit
    const kopi = await createProduct(owner, {
      categoryId: cat.id,
      code: 'KOPI',
      name: 'Kopi Tubruk',
      baseUomId: pcs.id,
      hasVariants: false,
    })
    await updateProduct(owner, { id: kopi.product.id, code: 'KOPI2' })

    const kopiDb = await withTestTenant(tenantId, async (tx) => {
      const pRes = await tx.execute(
        sql`SELECT code, version FROM product WHERE tenant_id = ${tenantId}::uuid AND id = ${kopi.product.id}::uuid`,
      )
      const sRes = await tx.execute(
        sql`SELECT sku_code, version FROM sku WHERE tenant_id = ${tenantId}::uuid AND id = ${kopi.skus[0]!.id}::uuid`,
      )
      const aRes = await tx.execute(
        sql`SELECT action, before_data, after_data FROM audit_log WHERE tenant_id = ${tenantId}::uuid AND entity_type = 'sku' AND entity_id = ${kopi.skus[0]!.id}::uuid ORDER BY chain_seq DESC LIMIT 1`,
      )
      return {
        prod: pRes.rows[0] as { code: string; version: number },
        sku: sRes.rows[0] as { sku_code: string; version: number },
        audit: aRes.rows[0] as { action: string; before_data: Record<string, unknown>; after_data: Record<string, unknown> },
      }
    })
    expect(kopiDb.prod.code).toBe('KOPI2')
    expect(kopiDb.sku.sku_code).toBe('KOPI2')
    expect(Number(kopiDb.sku.version)).toBe(Number(kopiDb.prod.version))
    expect(kopiDb.audit).toMatchObject({
      action: 'sku.updated',
      before_data: { skuCode: 'KOPI' },
      after_data: { skuCode: 'KOPI2' },
    })

    // 2. Variant product: manual SKU code kept; preview & renameSkuPrefix=true updates matching prefix SKUs only
    const kaos = await createProduct(owner, {
      categoryId: cat.id,
      code: 'KAOS',
      name: 'Kaos Polos',
      baseUomId: pcs.id,
      hasVariants: true,
      attributes: [{ name: 'Ukuran', values: ['S', 'M', 'L'] }],
    })
    const skuL = kaos.skus.find((s) => s.variantLabel === 'L')!
    await updateSku(owner, { skuId: skuL.id, skuCode: 'SPESIAL-01' })

    const preview = await previewProductCodeChange(owner, {
      productId: kaos.product.id,
      newCode: 'TSHIRT',
    })
    expect(preview.hasVariants).toBe(true)
    expect(preview.plan.rename.map((r) => ({ from: r.from, to: r.to }))).toEqual([
      { from: 'KAOS-S', to: 'TSHIRT-S' },
      { from: 'KAOS-M', to: 'TSHIRT-M' },
    ])
    expect(preview.plan.skipped).toEqual([
      { id: skuL.id, skuCode: 'SPESIAL-01', reason: 'NO_OLD_PREFIX' },
    ])

    await updateProduct(owner, { id: kaos.product.id, code: 'TSHIRT', renameSkuPrefix: true })
    const kaosSkusAfter = await withTestTenant(tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT sku_code FROM sku WHERE tenant_id = ${tenantId}::uuid AND product_id = ${kaos.product.id}::uuid AND deleted_at IS NULL ORDER BY sort_order ASC`,
      )
      return (res.rows as Array<{ sku_code: string }>).map((r) => r.sku_code)
    })
    expect(kaosSkusAfter).toEqual(['TSHIRT-S', 'TSHIRT-M', 'SPESIAL-01'])

    // 3. Variant product with renameSkuPrefix=false keeps SKU codes unchanged
    await updateProduct(owner, { id: kaos.product.id, code: 'BAJU', renameSkuPrefix: false })
    const kaosSkusAfterKeep = await withTestTenant(tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT sku_code FROM sku WHERE tenant_id = ${tenantId}::uuid AND product_id = ${kaos.product.id}::uuid AND deleted_at IS NULL ORDER BY sort_order ASC`,
      )
      return (res.rows as Array<{ sku_code: string }>).map((r) => r.sku_code)
    })
    expect(kaosSkusAfterKeep).toEqual(['TSHIRT-S', 'TSHIRT-M', 'SPESIAL-01'])

    // 4. updateSku rejects changing skuCode on a non-variant product
    await expect(
      updateSku(owner, { skuId: kopi.skus[0]!.id, skuCode: 'LAIN' }),
    ).rejects.toThrow(/admin\.catalog\.defaultSkuCodeFollowsProduct/)
    // ...and deactivating its only SKU (the product status is the switch); re-enabling stays allowed
    await expect(
      updateSku(owner, { skuId: kopi.skus[0]!.id, isActive: false }),
    ).rejects.toThrow(/admin\.catalog\.defaultSkuStatusFollowsProduct/)
    await updateSku(owner, { skuId: kopi.skus[0]!.id, isActive: true })

    // 5. Case-insensitive product code collision throws productCodeTaken
    await expect(
      createProduct(owner, {
        categoryId: cat.id,
        code: 'kopi2',
        name: 'Kopi Beda Case',
        baseUomId: pcs.id,
      }),
    ).rejects.toThrow(/admin\.catalog\.productCodeTaken/)

    // 6. Variant SKU code colliding with a single-SKU product code throws skuCodeTaken
    const teh = await createProduct(owner, {
      categoryId: cat.id,
      code: 'TEH',
      name: 'Teh',
      baseUomId: pcs.id,
      hasVariants: true,
      attributes: [{ name: 'Ukuran', values: ['L'] }],
    })
    const tehSku = teh.skus[0]!
    expect(tehSku.skuCode).toBe('TEH-L')
    await expect(
      createProduct(owner, {
        categoryId: cat.id,
        code: 'teh-l',
        name: 'Teh Single',
        baseUomId: pcs.id,
        hasVariants: false,
      }),
    ).rejects.toThrow(/admin\.catalog\.skuCodeTaken/)
  })
})
