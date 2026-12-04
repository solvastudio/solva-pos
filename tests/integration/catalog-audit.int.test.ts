import { sql } from 'drizzle-orm'
import { webcrypto } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator, toNonNegMoney } from '~/lib/kernel'
import {
  listAudit,
  verifyTenantAuditChain,
  type AuditActorContext,
} from '~/modules/audit/public'
import { auditRisk } from '~/modules/audit/shared'
import {
  __clearHasTransactionsPortForTests,
  addSkuUom,
  createCategory,
  createProduct,
  createUom,
  deleteCategory,
  deleteProduct,
  deleteUom,
  removeSkuUom,
  setPrice,
  setPricesBulk,
  updateCategory,
  updateProduct,
  updateSkuUom,
  updateUom,
  type CatalogActor,
} from '~/modules/catalog/public'
import {
  createLegalEntity,
  createOutlet,
  createTenant,
  getTenantAuthMetadataBySlug,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
import { deleteSupplier, saveSupplier } from '~/modules/inventory/public'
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

const testOp = { platformUserId: testIdGen.newId(), email: 'op-cat-audit@example.test' }

async function setupAuditCatalogTenant(prefix: string) {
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
  const le = await createLegalEntity(idActor, { name: 'PT CatAudit', isPkp: false })
  const outletA = await createOutlet(idActor, {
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
  const auditActor: AuditActorContext = {
    tenantId: created.tenantId,
    appUserId: created.ownerInvite.appUserId,
    outletIds: null,
    permissions: new Set(PERMISSION_CODES),
  }
  return { tenantId: created.tenantId, owner, idActor, auditActor, outletA }
}

async function rawAuditCount(tenantId: string): Promise<number> {
  return withTestTenant(tenantId, async (tx) => {
    const res = await tx.execute(sql`SELECT count(*)::int AS cnt FROM audit_log`)
    return Number((res.rows[0] as { cnt: number }).cnt)
  })
}

async function latestAuditRow(tenantId: string) {
  return withTestTenant(tenantId, async (tx) => {
    const res = await tx.execute(
      sql`SELECT * FROM audit_log ORDER BY chain_seq DESC LIMIT 1`,
    )
    return res.rows[0] as Record<string, unknown>
  })
}

describe('catalog & supplier generic audit engine integration', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
    __clearHasTransactionsPortForTests()
  })

  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  it('covers cases 1-18: CRUD diffs, no-ops, labels, roots, batching, history, rollback, and chain verification', async () => {
    const { tenantId, owner, idActor, auditActor, outletA } =
      await setupAuditCatalogTenant('cataud')

    // 1. createCategory('Minuman')
    const cat1 = await createCategory(owner, { name: 'Minuman' })
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'category.created',
      entity_type: 'category',
      entity_id: cat1.id,
      entity_label: 'Minuman',
      before_data: null,
      after_data: { name: 'Minuman', parent: null },
    })

    // 2. updateCategory rename
    await updateCategory(owner, { id: cat1.id, name: 'Makanan' })
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'category.updated',
      before_data: { name: 'Minuman' },
      after_data: { name: 'Makanan' },
    })

    // 3. updateCategory no-op -> no new audit entry
    const countBeforeNoopCat = await rawAuditCount(tenantId)
    await updateCategory(owner, { id: cat1.id, name: 'Makanan' })
    expect(await rawAuditCount(tenantId)).toBe(countBeforeNoopCat)

    // 4. deleteCategory
    const catTemp = await createCategory(owner, { name: 'Snack' })
    await deleteCategory(owner, catTemp.id)
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'category.deleted',
      entity_id: catTemp.id,
      before_data: { name: 'Snack', parent: null },
      after_data: null,
    })

    // 5. createUom, updateUom, deleteUom
    const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces', allowFraction: false })
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'uom.created',
      entity_label: 'Pieces (pcs)',
    })
    const box = await createUom(owner, { code: 'box', name: 'Box', allowFraction: false })
    await updateUom(owner, { id: box.id, name: 'Dus' })
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'uom.updated',
      entity_label: 'Dus (box)',
      before_data: { name: 'Box' },
      after_data: { name: 'Dus' },
    })
    const tmpUom = await createUom(owner, { code: 'tmp', name: 'Temp', allowFraction: false })
    await deleteUom(owner, tmpUom.id)
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'uom.deleted',
      entity_label: 'Temp (tmp)',
      after_data: null,
    })

    // 6. createProduct (single SKU)
    const prod = await createProduct(owner, {
      categoryId: cat1.id,
      code: 'ET-01',
      name: 'Es Teh',
      baseUomId: pcs.id,
      taxable: false,
    })
    const prodId = prod.product.id
    const skuId = prod.skus[0]!.id
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'product.created',
      entity_type: 'product',
      entity_id: prodId,
      entity_label: 'Es Teh',
      before_data: null,
      after_data: {
        code: 'ET-01',
        name: 'Es Teh',
        category: 'Makanan',
        baseUom: 'pcs',
        productType: 'RETAIL',
        hasVariants: false,
        trackStock: true,
        taxable: false,
        isActive: true,
        isOpenPrice: false,
        skuCount: 1,
      },
    })

    // 7. updateProduct changing name and taxable
    await updateProduct(owner, { id: prodId, name: 'Es Teh Manis', taxable: true })
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'product.updated',
      before_data: { name: 'Es Teh', taxable: false },
      after_data: { name: 'Es Teh Manis', taxable: true },
    })

    // 8. updateProduct changing category -> human category names
    const catMinuman = await createCategory(owner, { name: 'Minuman Segar' })
    await updateProduct(owner, { id: prodId, categoryId: catMinuman.id })
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'product.updated',
      before_data: { category: 'Makanan' },
      after_data: { category: 'Minuman Segar' },
    })

    // 9. updateProduct no-op -> no new audit entry
    const countBeforeNoopProd = await rawAuditCount(tenantId)
    await updateProduct(owner, { id: prodId, name: 'Es Teh Manis' })
    expect(await rawAuditCount(tenantId)).toBe(countBeforeNoopProd)

    // 11. addSkuUom, updateSkuUom, removeSkuUom -> root_entity_type='product'
    const skuUom = await addSkuUom(owner, {
      skuId,
      uomId: box.id,
      conversionFactor: '12',
    })
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'sku_uom.created',
      root_entity_type: 'product',
      root_entity_id: prodId,
    })
    expect(String((await latestAuditRow(tenantId)).entity_label)).toContain('Es Teh Manis')
    expect(String((await latestAuditRow(tenantId)).entity_label)).toContain('box')

    await updateSkuUom(owner, { id: skuUom.id, conversionFactor: '24' })
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'sku_uom.updated',
      before_data: { conversionFactor: '12.0000' },
      after_data: { conversionFactor: '24.0000' },
      root_entity_type: 'product',
      root_entity_id: prodId,
    })

    await removeSkuUom(owner, skuUom.id)
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'sku_uom.deleted',
      root_entity_type: 'product',
      root_entity_id: prodId,
      after_data: null,
    })

    // 12. updateProduct (single-SKU code sync) -> sku.updated with product root
    await updateProduct(owner, { id: prodId, code: 'ET-01-ALT' })
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'sku.updated',
      root_entity_type: 'product',
      root_entity_id: prodId,
      before_data: { skuCode: 'ET-01' },
      after_data: { skuCode: 'ET-01-ALT' },
    })

    // 14. setPrice -> price.changed carries entity_label and root product
    await setPrice(owner, {
      skuId,
      uomId: pcs.id,
      outletId: outletA.id,
      price: toNonNegMoney(6000),
    })
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'price.changed',
      entity_label: 'Es Teh Manis',
      root_entity_type: 'product',
      root_entity_id: prodId,
    })

    // Other product to ensure history isolation
    const otherProd = await createProduct(owner, {
      categoryId: catMinuman.id,
      code: 'KP-99',
      name: 'Kopi Tubruk',
      baseUomId: pcs.id,
    })

    // 16. History tab query for prodId
    const history = await listAudit(auditActor, {
      historyEntityType: 'product',
      historyEntityId: prodId,
    })
    const historyActions = history.rows.map((r) => r.action)
    expect(historyActions).toContain('product.created')
    expect(historyActions).toContain('product.updated')
    expect(historyActions).toContain('sku_uom.created')
    expect(historyActions).toContain('sku_uom.updated')
    expect(historyActions).toContain('sku_uom.deleted')
    expect(historyActions).toContain('sku.updated')
    expect(historyActions).toContain('price.changed')
    expect(history.rows.every((r) => r.entityId === prodId || r.rootEntityId === prodId)).toBe(true)

    // 10. deleteProduct (using otherProd) -> product.deleted + HIGH risk
    await deleteProduct(owner, otherProd.product.id)
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'product.deleted',
      entity_id: otherProd.product.id,
      entity_label: 'Kopi Tubruk',
      after_data: null,
    })
    expect(auditRisk('product.deleted')).toBe('HIGH')

    // 13. saveSupplier create, update, deleteSupplier
    const sup = await saveSupplier(idActor, { name: 'PT Kopi', contact: '0811' })
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'supplier.created',
      entity_id: sup.id,
      entity_label: 'PT Kopi',
      after_data: { name: 'PT Kopi', contact: '0811', active: true },
    })
    await saveSupplier(idActor, { id: sup.id, name: 'PT Kopi Jaya', contact: '0822' })
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'supplier.updated',
      before_data: { name: 'PT Kopi', contact: '0811' },
      after_data: { name: 'PT Kopi Jaya', contact: '0822' },
    })
    await deleteSupplier(idActor, sup.id)
    expect(await latestAuditRow(tenantId)).toMatchObject({
      action: 'supplier.deleted',
      entity_id: sup.id,
      after_data: null,
    })

    // 15. Bulk price operation shares one batch_id and sequential chain_seq
    const skuUom2 = await addSkuUom(owner, {
      skuId,
      uomId: box.id,
      conversionFactor: '12',
    })
    await setPricesBulk(owner, {
      outletId: outletA.id,
      items: [
        { skuId, uomId: pcs.id, price: toNonNegMoney(7000) },
        { skuId, uomId: skuUom2.uomId, price: toNonNegMoney(80000) },
      ],
    })
    await withTestTenant(tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT chain_seq, batch_id FROM audit_log ORDER BY chain_seq DESC LIMIT 2`,
      )
      const rows = res.rows as Array<{ chain_seq: string | number; batch_id: string | null }>
      expect(rows).toHaveLength(2)
      expect(rows[0]!.batch_id).not.toBeNull()
      expect(rows[0]!.batch_id).toBe(rows[1]!.batch_id)
      expect(Number(rows[0]!.chain_seq)).toBe(Number(rows[1]!.chain_seq) + 1)
    })

    // 18. Failed validation (deleteCategory with active product) writes no audit entry
    const countBeforeFail = await rawAuditCount(tenantId)
    await expect(deleteCategory(owner, catMinuman.id)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    })
    expect(await rawAuditCount(tenantId)).toBe(countBeforeFail)

    // 17. Chain verification across all operations
    await withTestTenant(tenantId, async (tx) => {
      expect((await verifyTenantAuditChain(auditActor)).ok).toBe(true)
      const cnt = await tx.execute(sql`SELECT count(*)::int AS cnt FROM audit_log`)
      expect(Number((cnt.rows[0] as { cnt: number }).cnt)).toBeGreaterThan(10)
    })
  })
})
