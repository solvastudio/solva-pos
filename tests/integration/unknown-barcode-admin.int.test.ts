import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import {
  addBarcode,
  applyUnknownBarcodeAction,
  createCategory,
  createProduct,
  createUom,
  listSkuUoms,
  listUnknownBarcodes,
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

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: idGen.newId(), email: 'op-unk-admin@example.test' }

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
  const owner: CatalogActor = {
    tenantId: created.tenantId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(PERMISSION_CODES),
    outletIds: null,
  }
  const cat = await createCategory(owner, { name: 'Minuman' })
  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  const dus = await createUom(owner, { code: 'dus', name: 'Dus' })
  const p1 = await createProduct(owner, {
    categoryId: cat.id,
    code: 'KOPI',
    name: 'Kopi Tubruk',
    baseUomId: pcs.id,
  })
  const p2 = await createProduct(owner, {
    categoryId: cat.id,
    code: 'TEH',
    name: 'Teh Hijau',
    baseUomId: pcs.id,
  })
  const uoms1 = await listSkuUoms(owner, p1.skus[0]!.id)
  const uoms2 = await listSkuUoms(owner, p2.skus[0]!.id)
  return {
    tenantId: created.tenantId,
    outA,
    outB,
    owner,
    dus,
    sku1Id: p1.skus[0]!.id,
    baseUom1Id: uoms1[0]!.id,
    sku2Id: p2.skus[0]!.id,
    baseUom2Id: uoms2[0]!.id,
  }
}

describe('unknown_barcode admin service (BR-CAT-031, FR-CAT-021)', () => {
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

  it('lists filtered reports, supports ignore and register actions, rejects taken barcodes, and enforces permission', async () => {
    const env = await setupEnv('unk-adm')

    const id1 = idGen.newId()
    const id2 = idGen.newId()
    const id3 = idGen.newId()
    const idTaken = idGen.newId()

    await withTestTenant(env.tenantId, async (tx) => {
      await tx.execute(sql`
        INSERT INTO unknown_barcode (id, tenant_id, outlet_id, barcode, barcode_key, scan_count, first_seen_at, last_seen_at, status)
        VALUES
          (${id1}::uuid, ${env.tenantId}::uuid, ${env.outA.id}::uuid, '8991001000002', '08991001000002', 2, '2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z', 'OPEN'),
          (${id2}::uuid, ${env.tenantId}::uuid, ${env.outB.id}::uuid, '8991001000019', '08991001000019', 5, '2026-12-02T08:00:00Z', '2026-12-02T10:00:00Z', 'OPEN'),
          (${id3}::uuid, ${env.tenantId}::uuid, ${env.outA.id}::uuid, '8991001000026', '08991001000026', 1, '2026-12-01T08:00:00Z', '2026-12-01T08:00:00Z', 'IGNORED'),
          (${idTaken}::uuid, ${env.tenantId}::uuid, ${env.outA.id}::uuid, '8991001000033', '08991001000033', 1, '2026-12-01T07:00:00Z', '2026-12-01T07:00:00Z', 'OPEN')
      `)
    })

    // 1. Default filter returns OPEN sorted newest first; outletId filter narrows down
    const allOpen = await listUnknownBarcodes(env.owner, {})
    expect(allOpen.map((r) => r.id)).toEqual([id2, id1, idTaken])
    const outAOnly = await listUnknownBarcodes(env.owner, { outletId: env.outA.id })
    expect(outAOnly.map((r) => r.id)).toEqual([id1, idTaken])

    // 2. Ignore sets status IGNORED + status_changed_by, second ignore fails with notOpen
    await applyUnknownBarcodeAction(env.owner, { action: 'ignore', id: id1 })
    const afterIgnore = await withTestTenant(env.tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT status, status_changed_by FROM unknown_barcode WHERE tenant_id = ${env.tenantId}::uuid AND id = ${id1}::uuid`,
      )
      return res.rows[0] as { status: string; status_changed_by: string | null }
    })
    expect(afterIgnore).toEqual({ status: 'IGNORED', status_changed_by: env.owner.appUserId })
    await expect(
      applyUnknownBarcodeAction(env.owner, { action: 'ignore', id: id1 }),
    ).rejects.toThrow(/admin\.unknownBarcodes\.notOpen/)

    // 3. Register adds barcode on base unit and auto-resolves the report
    await applyUnknownBarcodeAction(env.owner, { action: 'register', id: id2, skuId: env.sku1Id })
    const registeredState = await withTestTenant(env.tenantId, async (tx) => {
      const bRes = await tx.execute(
        sql`SELECT sku_uom_id, barcode FROM sku_uom_barcode WHERE tenant_id = ${env.tenantId}::uuid AND barcode_key = '08991001000019' AND deleted_at IS NULL`,
      )
      const uRes = await tx.execute(
        sql`SELECT status FROM unknown_barcode WHERE tenant_id = ${env.tenantId}::uuid AND id = ${id2}::uuid`,
      )
      return {
        barcodes: bRes.rows as Array<{ sku_uom_id: string; barcode: string }>,
        status: (uRes.rows[0] as { status: string }).status,
      }
    })
    expect(registeredState.barcodes).toEqual([{ sku_uom_id: env.baseUom1Id, barcode: '8991001000019' }])
    expect(registeredState.status).toBe('RESOLVED')

    // 4. Registering a barcode already held by another SKU fails with barcodeTakenBy and leaves OPEN
    await addBarcode(env.owner, { skuUomId: env.baseUom2Id, barcode: '8991001000033' })
    await withTestTenant(env.tenantId, async (tx) => {
      await tx.execute(
        sql`UPDATE unknown_barcode SET status = 'OPEN' WHERE tenant_id = ${env.tenantId}::uuid AND id = ${idTaken}::uuid`,
      )
    })
    await expect(
      applyUnknownBarcodeAction(env.owner, { action: 'register', id: idTaken, skuId: env.sku1Id }),
    ).rejects.toThrow(/barcodeTakenBy/)
    const stillOpen = await withTestTenant(env.tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT status FROM unknown_barcode WHERE tenant_id = ${env.tenantId}::uuid AND id = ${idTaken}::uuid`,
      )
      return (res.rows[0] as { status: string }).status
    })
    expect(stillOpen).toBe('OPEN')

    // 5. Missing catalog.manage permission rejected with FORBIDDEN
    const viewer: CatalogActor = {
      tenantId: env.tenantId,
      appUserId: env.owner.appUserId,
      permissions: new Set(['catalog.view']),
      outletIds: null,
    }
    await expect(listUnknownBarcodes(viewer, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      applyUnknownBarcodeAction(viewer, { action: 'ignore', id: idTaken }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // 6. A manager limited to outlet A neither sees nor acts on outlet B reports
    const idB = idGen.newId()
    await withTestTenant(env.tenantId, async (tx) => {
      await tx.execute(sql`
        INSERT INTO unknown_barcode (id, tenant_id, outlet_id, barcode, barcode_key, scan_count, first_seen_at, last_seen_at, status)
        VALUES (${idB}::uuid, ${env.tenantId}::uuid, ${env.outB.id}::uuid, '8991001000040', '08991001000040', 1, '2026-12-03T08:00:00Z', '2026-12-03T08:00:00Z', 'OPEN')
      `)
    })
    const scoped: CatalogActor = { ...env.owner, outletIds: [env.outA.id] }
    const scopedList = await listUnknownBarcodes(scoped, {})
    expect(scopedList.length).toBeGreaterThan(0)
    expect(scopedList.every((r) => r.outletId === env.outA.id)).toBe(true)
    await expect(listUnknownBarcodes(scoped, { outletId: env.outB.id })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    await expect(
      applyUnknownBarcodeAction(scoped, { action: 'ignore', id: idB }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      applyUnknownBarcodeAction(scoped, { action: 'register', id: idB, skuId: env.sku1Id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
