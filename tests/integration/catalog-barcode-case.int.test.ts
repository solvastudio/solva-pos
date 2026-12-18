import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import {
  addBarcode,
  createCategory,
  createProduct,
  createUom,
  listSkuUoms,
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
import { lookupStockBarcode } from '~/modules/inventory/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { uniqueSlug, withTestTenant } from './helpers/tenants'

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: idGen.newId(), email: 'op-bc-case@example.test' }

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
  const cat = await createCategory(owner, { name: 'Minuman' })
  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  return { tenantId: created.tenantId, idActor, outlet, owner, cat, pcs }
}

describe('barcodes are not case sensitive (BR-CAT-026, EC-227)', () => {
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

  it('stores the original spelling with a lower-case key and rejects the same code in another case', async () => {
    const env = await setupEnv('bc-case-dup')
    const p1 = await createProduct(env.owner, { categoryId: env.cat.id, code: 'P1', name: 'Kaos Lama', baseUomId: env.pcs.id })
    const p2 = await createProduct(env.owner, { categoryId: env.cat.id, code: 'P2', name: 'Kaos Baru', baseUomId: env.pcs.id })
    const su1 = (await listSkuUoms(env.owner, p1.skus[0]!.id))[0]!
    const su2 = (await listSkuUoms(env.owner, p2.skus[0]!.id))[0]!

    const stored = await addBarcode(env.owner, { skuUomId: su1.id, barcode: 'AB-1' })
    expect(stored.barcode).toBe('AB-1')
    expect(stored.barcodeKey).toBe('ab-1')

    await expect(addBarcode(env.owner, { skuUomId: su2.id, barcode: 'ab-1' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.catalog.barcodeTakenBy',
      meta: { params: { product: 'Kaos Lama' } },
    })
  })

  it('finds a SKU unit by scan in any letter case and merges unknown scans that differ only by case', async () => {
    const env = await setupEnv('bc-case-scan')
    const p = await createProduct(env.owner, { categoryId: env.cat.id, code: 'KAOS', name: 'Kaos', baseUomId: env.pcs.id })
    const su = (await listSkuUoms(env.owner, p.skus[0]!.id))[0]!
    await addBarcode(env.owner, { skuUomId: su.id, barcode: 'Kaos-M' })

    for (const scan of ['KAOS-M', 'kaos-m', ' Kaos-M ']) {
      const hit = await lookupStockBarcode(env.idActor, { barcode: scan, outletId: env.outlet.id })
      expect(hit).toEqual({ skuId: p.skus[0]!.id, uomId: env.pcs.id, uomCode: 'pcs', isBase: true })
    }

    await lookupStockBarcode(env.idActor, { barcode: 'NOPE-1', outletId: env.outlet.id })
    await lookupStockBarcode(env.idActor, { barcode: 'nope-1', outletId: env.outlet.id })
    const rows = await withTestTenant(env.tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT barcode_key, scan_count FROM unknown_barcode WHERE tenant_id = ${env.tenantId}::uuid`,
      )
      return res.rows as Array<{ barcode_key: string; scan_count: number }>
    })
    expect(rows).toEqual([{ barcode_key: 'nope-1', scan_count: 2 }])
  })
})
