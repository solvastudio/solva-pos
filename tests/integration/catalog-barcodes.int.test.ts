import { sql } from 'drizzle-orm'
import { webcrypto } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  addBarcode,
  addSkuUom,
  type CatalogActor,
  checkBarcode,
  createCategory,
  createProduct,
  createUom,
  generateBarcode,
  listSkuUoms,
  removeBarcode,
  removeSkuUom,
  setPrimaryBarcode,
  updateProduct,
} from '~/modules/catalog/public'
import { buildInternalEan13 } from '~/modules/catalog/shared'
import {
  createLegalEntity,
  createOutlet,
  createTenant,
  getTenantAuthMetadataBySlug,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
import { createIdGenerator } from '~/lib/kernel'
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

const testOp = { platformUserId: testIdGen.newId(), email: 'op-cat-bc@example.test' }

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
    permissions: new Set(['catalog.manage']),
    outletIds: null,
  }

  return { tenantId: created.tenantId, owner, outlet }
}

async function getTenantVersion(tenantId: string): Promise<number> {
  return withTestTenant(tenantId, async (tx) => {
    const res = await tx.execute(
      sql`SELECT version FROM tenant_sync WHERE tenant_id = ${tenantId}::uuid`,
    )
    return Number((res.rows[0] as { version: string | number }).version)
  })
}

async function seedSingleProduct(owner: CatalogActor, code: string, name: string) {
  const cat = await createCategory(owner, { name: `Cat-${code}` })
  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  const dus = await createUom(owner, { code: 'dus', name: 'Carton' })
  const created = await createProduct(owner, {
    categoryId: cat.id,
    code,
    name,
    baseUomId: pcs.id,
  })
  const sku = created.skus[0]!
  const uoms = await listSkuUoms(owner, sku.id)
  return { cat, pcs, dus, product: created.product, sku, baseSkuUom: uoms[0]! }
}

describe('catalog barcode service (BR-CAT-025..027)', () => {
  beforeEach(() => {
    composeServer()
  })

  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  it('adds barcodes, sets first as primary, and builds GTIN-14 barcode_key', async () => {
    const { owner } = await setupCatalogTenant('bc-svc-add')
    const { baseSkuUom } = await seedSingleProduct(owner, 'SUSU', 'Susu 1L')

    const b1 = await addBarcode(owner, { skuUomId: baseSkuUom.id, barcode: '8991001000002' })
    const b2 = await addBarcode(owner, { skuUomId: baseSkuUom.id, barcode: '8991001000019' })

    expect(b1.isPrimary).toBe(true)
    expect(b1.sortOrder).toBe(0)
    expect(b1.barcodeKey).toBe('08991001000002')
    expect(b2.isPrimary).toBe(false)
    expect(b2.sortOrder).toBe(1)
  })

  it('rejects duplicate barcode via GTIN-14 key and still blocks when holder product is inactive', async () => {
    const { owner } = await setupCatalogTenant('bc-svc-dup')
    const cat = await createCategory(owner, { name: 'Minuman' })
    const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
    const p1 = await createProduct(owner, {
      categoryId: cat.id,
      code: 'P1',
      name: 'Susu Lama',
      baseUomId: pcs.id,
    })
    const p2 = await createProduct(owner, {
      categoryId: cat.id,
      code: 'P2',
      name: 'Susu Baru',
      baseUomId: pcs.id,
    })
    const su1 = (await listSkuUoms(owner, p1.skus[0]!.id))[0]!
    const su2 = (await listSkuUoms(owner, p2.skus[0]!.id))[0]!

    await addBarcode(owner, { skuUomId: su1.id, barcode: '036000291452' })

    await expect(
      addBarcode(owner, { skuUomId: su2.id, barcode: '0036000291452' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.catalog.barcodeTakenBy',
      meta: { params: { product: 'Susu Lama' } },
    })

    await updateProduct(owner, { id: p1.product.id, isActive: false })

    await expect(
      addBarcode(owner, { skuUomId: su2.id, barcode: '0036000291452' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.catalog.barcodeTakenBy',
      meta: { params: { product: 'Susu Lama' } },
    })
  })

  it('promotes the next barcode when primary is removed and switches primary with setPrimaryBarcode', async () => {
    const { tenantId, owner } = await setupCatalogTenant('bc-svc-pri')
    const { baseSkuUom } = await seedSingleProduct(owner, 'TEH', 'Teh')

    const b1 = await addBarcode(owner, { skuUomId: baseSkuUom.id, barcode: '8991001000002' })
    const b2 = await addBarcode(owner, { skuUomId: baseSkuUom.id, barcode: '8991001000019' })

    const removed = await removeBarcode(owner, { id: b1.id })
    expect(removed).toEqual({ removedId: b1.id, promotedId: b2.id })

    const b3 = await addBarcode(owner, { skuUomId: baseSkuUom.id, barcode: '8991001000026' })
    expect(b3.isPrimary).toBe(false)

    const switched = await setPrimaryBarcode(owner, { id: b3.id })
    expect(switched.isPrimary).toBe(true)

    const activePrimaries = await withTestTenant(tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT id FROM sku_uom_barcode WHERE tenant_id = ${tenantId}::uuid AND sku_uom_id = ${baseSkuUom.id}::uuid AND is_primary AND deleted_at IS NULL`,
      )
      return res.rows as Array<{ id: string }>
    })
    expect(activePrimaries).toHaveLength(1)
    expect(activePrimaries[0]!.id).toBe(b3.id)
  })

  it('generates monotonic internal EAN-13 barcodes and skips manually taken sequence numbers', async () => {
    const { owner } = await setupCatalogTenant('bc-svc-gen')
    const { baseSkuUom } = await seedSingleProduct(owner, 'KOPI', 'Kopi')

    const g1 = await generateBarcode(owner, { skuUomId: baseSkuUom.id })
    const g2 = await generateBarcode(owner, { skuUomId: baseSkuUom.id })
    expect(g1.barcode).toBe('2000000000015')
    expect(g2.barcode).toBe('2000000000022')

    await addBarcode(owner, { skuUomId: baseSkuUom.id, barcode: '2000000000039' })
    const g4 = await generateBarcode(owner, { skuUomId: baseSkuUom.id })
    expect(g4.barcode).toBe('2000000000046')
  })

  it('skips a long run of taken sequence numbers in one generation and moves the sequence forward', async () => {
    const { owner } = await setupCatalogTenant('bc-svc-run')
    const { baseSkuUom } = await seedSingleProduct(owner, 'RUN', 'Run')

    // Sequence numbers 1..45 are taken by hand: more than two scan windows.
    for (let seq = 1; seq <= 45; seq += 1) {
      await addBarcode(owner, { skuUomId: baseSkuUom.id, barcode: buildInternalEan13(seq) })
    }
    const g1 = await generateBarcode(owner, { skuUomId: baseSkuUom.id })
    expect(g1.barcode).toBe(buildInternalEan13(46))
    const g2 = await generateBarcode(owner, { skuUomId: baseSkuUom.id })
    expect(g2.barcode).toBe(buildInternalEan13(47))
  })

  it('enforces the 50-barcode technical guard per (SKU, UOM)', async () => {
    const { owner } = await setupCatalogTenant('bc-svc-lim')
    const { baseSkuUom } = await seedSingleProduct(owner, 'LIM', 'Limit')

    for (let i = 0; i < 50; i += 1) {
      await addBarcode(owner, { skuUomId: baseSkuUom.id, barcode: `TEST-${i}` })
    }

    await expect(
      addBarcode(owner, { skuUomId: baseSkuUom.id, barcode: 'TEST-50' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.catalog.barcodeLimitReached',
    })
  })

  it('cascades tombstone to barcodes when removeSkuUom is called', async () => {
    const { tenantId, owner } = await setupCatalogTenant('bc-svc-cas')
    const { sku, dus } = await seedSingleProduct(owner, 'CAS', 'Cascade')

    const dusUom = await addSkuUom(owner, { skuId: sku.id, uomId: dus.id, conversionFactor: '12' })
    const bc = await addBarcode(owner, { skuUomId: dusUom.id, barcode: '8991001000002' })

    await removeSkuUom(owner, dusUom.id)

    const deletedAt = await withTestTenant(tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT deleted_at FROM sku_uom_barcode WHERE tenant_id = ${tenantId}::uuid AND id = ${bc.id}::uuid`,
      )
      return (res.rows[0] as { deleted_at: string | null }).deleted_at
    })
    expect(deletedAt).not.toBeNull()
  })

  it('checks barcode availability, warnings, version increment, and audit entry', async () => {
    const { tenantId, owner } = await setupCatalogTenant('bc-svc-chk')
    const { baseSkuUom } = await seedSingleProduct(owner, 'CHK', 'Check')

    const freeCheck = await checkBarcode(owner, { barcode: '8991001000003' })
    expect(freeCheck.status).toBe('FREE')
    expect(freeCheck.warnings).toEqual(['CHECK_DIGIT_INVALID'])

    const vBefore = await getTenantVersion(tenantId)
    await addBarcode(owner, { skuUomId: baseSkuUom.id, barcode: '8991001000002' })
    const vAfter = await getTenantVersion(tenantId)
    expect(vAfter).toBe(vBefore + 1)

    const takenCheck = await checkBarcode(owner, { barcode: '8991001000002' })
    expect(takenCheck.status).toBe('TAKEN')
    expect(takenCheck.holder?.productName).toBe('Check')

    const auditRows = await withTestTenant(tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT entity_type, root_entity_type FROM audit_log WHERE tenant_id = ${tenantId}::uuid AND entity_type = 'sku_uom_barcode'`,
      )
      return res.rows as Array<{ entity_type: string; root_entity_type: string | null }>
    })
    expect(auditRows).toHaveLength(1)
    expect(auditRows[0]!.root_entity_type).toBe('product')
  })
})
