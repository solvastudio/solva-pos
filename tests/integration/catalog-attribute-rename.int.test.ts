import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import {
  createCategory,
  createProduct,
  createUom,
  listProductVariants,
  previewAttributeValueRename,
  renameAttributeValue,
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

const testOp = { platformUserId: testIdGen.newId(), email: 'op-attr-rename@example.test' }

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
  const cat = await createCategory(owner, { name: 'Pakaian' })
  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  return { tenantId: created.tenantId, owner, cat, pcs }
}

describe('catalog attribute value rename (BR-CAT-030)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  it('previews and applies value rename, updates labels/codes in one version, and enforces conflict rules', async () => {
    const { tenantId, owner, cat, pcs } = await setupCatalogTenant('attr-ren')

    const created = await createProduct(owner, {
      categoryId: cat.id,
      code: 'KAOS01',
      name: 'Kaos 01',
      baseUomId: pcs.id,
      hasVariants: true,
      attributes: [
        { name: 'Ukuran', values: ['S', 'M'] },
        { name: 'Warna', values: ['Merah', 'Biru'] },
      ],
    })

    const variants = await listProductVariants(owner, created.product.id)
    const warnaAttr = variants.attributes.find((a) => a.attribute.name === 'Warna')!
    const merahVal = warnaAttr.values.find((v) => v.value === 'Merah')!
    const biruVal = warnaAttr.values.find((v) => v.value === 'Biru')!

    const skuSMer = variants.skus.find((s) => s.skuCode === 'KAOS01-S-MER')!
    const skuMMer = variants.skus.find((s) => s.skuCode === 'KAOS01-M-MER')!

    // Hand-edit KAOS01-M-MER
    await updateSku(owner, { skuId: skuMMer.id, skuCode: 'KAOS01-SPESIAL' })

    // 1. Preview Merah -> Maroon
    const prev = await previewAttributeValueRename(owner, {
      productId: created.product.id,
      attributeValueId: merahVal.id,
      value: 'Maroon',
    })
    expect(prev.oldValue).toBe('Merah')
    expect(prev.plan.labels).toHaveLength(2)
    expect(prev.plan.rename).toEqual([
      { id: skuSMer.id, from: 'KAOS01-S-MER', to: 'KAOS01-S-MAR' },
    ])
    expect(prev.plan.skipped).toEqual([
      { id: skuMMer.id, skuCode: 'KAOS01-SPESIAL', reason: 'NOT_GENERATED' },
    ])

    // 2. Rename with renameSkuCodes: true
    const renamed = await renameAttributeValue(owner, {
      productId: created.product.id,
      attributeValueId: merahVal.id,
      value: 'Maroon',
      renameSkuCodes: true,
    })
    expect(renamed.updatedSkuIds).toHaveLength(2)
    expect(renamed.version).not.toBeNull()

    const afterMaroon = await withTestTenant(tenantId, async (tx) => {
      const valRes = await tx.execute(
        sql`SELECT value FROM attribute_value WHERE tenant_id = ${tenantId}::uuid AND id = ${merahVal.id}::uuid`,
      )
      const skuRes = await tx.execute(
        sql`SELECT id, sku_code, variant_label, version FROM sku WHERE tenant_id = ${tenantId}::uuid AND id = ANY(ARRAY[${skuSMer.id}::uuid, ${skuMMer.id}::uuid])`,
      )
      const auditRes = await tx.execute(
        sql`SELECT entity_id, batch_id FROM audit_log WHERE tenant_id = ${tenantId}::uuid AND entity_type = 'sku' AND action = 'sku.updated' AND entity_id = ANY(ARRAY[${skuSMer.id}::uuid, ${skuMMer.id}::uuid]) ORDER BY occurred_at DESC`,
      )
      return {
        val: (valRes.rows[0] as { value: string }).value,
        skus: skuRes.rows as Array<{
          id: string
          sku_code: string
          variant_label: string | null
          version: number
        }>,
        audits: auditRes.rows as Array<{ entity_id: string; batch_id: string | null }>,
      }
    })
    expect(afterMaroon.val).toBe('Maroon')
    const sMerAfter = afterMaroon.skus.find((s) => s.id === skuSMer.id)!
    const mMerAfter = afterMaroon.skus.find((s) => s.id === skuMMer.id)!
    expect(sMerAfter.sku_code).toBe('KAOS01-S-MAR')
    expect(sMerAfter.variant_label).toBe('S / Maroon')
    expect(Number(sMerAfter.version)).toBe(renamed.version)
    expect(mMerAfter.sku_code).toBe('KAOS01-SPESIAL')
    expect(mMerAfter.variant_label).toBe('M / Maroon')
    expect(Number(mMerAfter.version)).toBe(renamed.version)
    const batchIds = new Set(afterMaroon.audits.slice(0, 2).map((a) => a.batch_id))
    expect(batchIds.size).toBe(1)

    // 3. Labels-only rename: Biru -> Navy with renameSkuCodes: false
    const navyRes = await renameAttributeValue(owner, {
      productId: created.product.id,
      attributeValueId: biruVal.id,
      value: 'Navy',
      renameSkuCodes: false,
    })
    expect(navyRes.version).not.toBeNull()
    const afterNavy = await listProductVariants(owner, created.product.id)
    const skuSBir = afterNavy.skus.find((s) => s.skuCode === 'KAOS01-S-BIR')!
    const skuMBir = afterNavy.skus.find((s) => s.skuCode === 'KAOS01-M-BIR')!
    expect(skuSBir.variantLabel).toBe('S / Navy')
    expect(skuMBir.variantLabel).toBe('M / Navy')

    // 4. Case-insensitive duplicate attribute value rejected
    await expect(
      renameAttributeValue(owner, {
        productId: created.product.id,
        attributeValueId: merahVal.id,
        value: 'navy',
        renameSkuCodes: false,
      }),
    ).rejects.toThrow(/admin\.catalog\.attributeValueTaken/)

    // 5. No-op rename returns version: null without writing audit
    const auditCountBefore = await withTestTenant(tenantId, async (tx) => {
      const r = await tx.execute(
        sql`SELECT count(*)::int AS cnt FROM audit_log WHERE tenant_id = ${tenantId}::uuid`,
      )
      return (r.rows[0] as { cnt: number }).cnt
    })
    const noop = await renameAttributeValue(owner, {
      productId: created.product.id,
      attributeValueId: biruVal.id,
      value: 'Navy',
      renameSkuCodes: true,
    })
    expect(noop).toEqual({ updatedSkuIds: [], version: null })
    const auditCountAfter = await withTestTenant(tenantId, async (tx) => {
      const r = await tx.execute(
        sql`SELECT count(*)::int AS cnt FROM audit_log WHERE tenant_id = ${tenantId}::uuid`,
      )
      return (r.rows[0] as { cnt: number }).cnt
    })
    expect(auditCountAfter).toBe(auditCountBefore)

    // 6. Cross-product SKU code clash rolls back the transaction
    await createProduct(owner, {
      categoryId: cat.id,
      code: 'KAOS01-S-SKY',
      name: 'Other Product',
      baseUomId: pcs.id,
    })
    await expect(
      renameAttributeValue(owner, {
        productId: created.product.id,
        attributeValueId: merahVal.id,
        value: 'Sky',
        renameSkuCodes: true,
      }),
    ).rejects.toThrow(/admin\.catalog\.skuCodeTaken/)

    const valueAfterRollback = await withTestTenant(tenantId, async (tx) => {
      const r = await tx.execute(
        sql`SELECT value FROM attribute_value WHERE tenant_id = ${tenantId}::uuid AND id = ${merahVal.id}::uuid`,
      )
      return (r.rows[0] as { value: string }).value
    })
    expect(valueAfterRollback).toBe('Maroon')
  })
})
