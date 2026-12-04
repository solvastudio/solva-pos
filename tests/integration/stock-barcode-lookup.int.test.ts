import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import {
  addBarcode,
  addSkuUom,
  createCategory,
  createProduct,
  createUom,
  listSkuUoms,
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

const testOp = { platformUserId: idGen.newId(), email: 'op-stk-scan@example.test' }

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
  const ownerCat: CatalogActor = {
    tenantId: created.tenantId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(PERMISSION_CODES),
    outletIds: null,
  }
  const cat = await createCategory(ownerCat, { name: 'Minuman' })
  const pcs = await createUom(ownerCat, { code: 'pcs', name: 'Pieces' })
  const dus = await createUom(ownerCat, { code: 'dus', name: 'Dus' })
  return { tenantId: created.tenantId, idActor, outA, outB, ownerCat, cat, pcs, dus }
}

describe('inventory lookupStockBarcode (BR-CAT-034)', () => {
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

  it('resolves base/derived UOM via barcode_key, records unknown barcodes for known outlets, and enforces scope', async () => {
    const env = await setupEnv('stk-scan')

    const susu = await createProduct(env.ownerCat, {
      categoryId: env.cat.id,
      code: 'SUSU',
      name: 'Susu UHT',
      baseUomId: env.pcs.id,
      barcode: '08991001000002',
    })
    const susuDus = await addSkuUom(env.ownerCat, {
      skuId: susu.skus[0]!.id,
      uomId: env.dus.id,
      conversionFactor: '12',
    })
    await addBarcode(env.ownerCat, { skuUomId: susuDus.id, barcode: '8991001000019' })

    const inactive = await createProduct(env.ownerCat, {
      categoryId: env.cat.id,
      code: 'MATI',
      name: 'Inactive',
      baseUomId: env.pcs.id,
      barcode: '8991001000026',
    })
    await updateProduct(env.ownerCat, { id: inactive.product.id, isActive: false })
    await listSkuUoms(env.ownerCat, susu.skus[0]!.id)

    // 1 & 3. Base UOM match via GTIN barcode_key equivalence (13 digits matches stored 14-digit)
    const mBase = await lookupStockBarcode(env.idActor, {
      barcode: '8991001000002',
      outletId: env.outA.id,
    })
    expect(mBase).toEqual({
      skuId: susu.skus[0]!.id,
      uomId: env.pcs.id,
      uomCode: 'pcs',
      isBase: true,
    })

    // 2. Derived UOM match
    const mDus = await lookupStockBarcode(env.idActor, {
      barcode: '8991001000019',
      outletId: env.outA.id,
    })
    expect(mDus).toEqual({
      skuId: susu.skus[0]!.id,
      uomId: env.dus.id,
      uomCode: 'dus',
      isBase: false,
    })

    // 4. Inactive product barcode returns null and is NOT logged as unknown_barcode
    const mInactive = await lookupStockBarcode(env.idActor, {
      barcode: '8991001000026',
      outletId: env.outA.id,
    })
    expect(mInactive).toBeNull()

    // 5. Completely unknown barcode with outletId is logged and accumulates scan_count
    expect(
      await lookupStockBarcode(env.idActor, { barcode: '8991001000033', outletId: env.outA.id }),
    ).toBeNull()
    expect(
      await lookupStockBarcode(env.idActor, { barcode: '8991001000033', outletId: env.outA.id }),
    ).toBeNull()

    // 6. Completely unknown barcode without outletId returns null without logging
    expect(await lookupStockBarcode(env.idActor, { barcode: '8991001000040' })).toBeNull()

    const rows = await withTestTenant(env.tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT barcode_key, scan_count, status, outlet_id FROM unknown_barcode WHERE tenant_id = ${env.tenantId}::uuid ORDER BY barcode_key`,
      )
      return res.rows as Array<{
        barcode_key: string
        scan_count: number
        status: string
        outlet_id: string
      }>
    })
    expect(rows).toEqual([
      {
        barcode_key: '08991001000033',
        scan_count: 2,
        status: 'OPEN',
        outlet_id: env.outA.id,
      },
    ])

    // 7. Missing inventory.manage permission rejected
    const noPerm: IdentityAuthActor = { ...env.idActor, permissions: new Set(['catalog.manage']) }
    await expect(
      lookupStockBarcode(noPerm, { barcode: '8991001000002', outletId: env.outA.id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // 8. Scoped actor outside outlet rejected
    const scoped: IdentityAuthActor = { ...env.idActor, outletIds: [env.outA.id] }
    await expect(
      lookupStockBarcode(scoped, { barcode: '8991001000002', outletId: env.outB.id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
