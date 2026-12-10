import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import { createCategory, createProduct, createUom, type CatalogActor } from '~/modules/catalog/public'
import {
  createLegalEntity,
  createOutlet,
  createTenant,
  getTenantAuthMetadataBySlug,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
import { listNonZeroStockBySkus } from '~/modules/inventory/public'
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

const testOp = { platformUserId: testIdGen.newId(), email: 'op-inv-sku-stock@example.test' }

describe('inventory listNonZeroStockBySkus', () => {
  afterAll(async () => {
    await closePools()
  })

  it('returns only non-zero stock balance rows for requested SKUs', async () => {
    const slug = uniqueSlug('sku-stock')
    const created = await createTenant(testOp, {
      slug,
      name: 'Sku Stock Tenant',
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
    const le = await createLegalEntity(idActor, { name: 'PT Stock', isPkp: false })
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
    const cat = await createCategory(owner, { name: 'Minuman' })
    const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
    const p1 = await createProduct(owner, {
      categoryId: cat.id,
      code: 'KOPI',
      name: 'Kopi',
      baseUomId: pcs.id,
      hasVariants: true,
      attributes: [{ name: 'Ukuran', values: ['S', 'M'] }],
    })
    const skuZero = p1.skus[0]!.id
    const skuPositive = p1.skus[1]!.id

    const rows = await withTestTenant(created.tenantId, async (tx) => {
      await tx.execute(sql`
        INSERT INTO stock_balance (outlet_id, sku_id, tenant_id, qty, inventory_value, cost_unknown)
        VALUES
          (${outlet.id}::uuid, ${skuZero}::uuid, ${created.tenantId}::uuid, 0, 0, true),
          (${outlet.id}::uuid, ${skuPositive}::uuid, ${created.tenantId}::uuid, 3, 30000, false)
      `)
      return listNonZeroStockBySkus(tx, created.tenantId, [skuZero, skuPositive])
    })

    expect(rows).toEqual([{ skuId: skuPositive, outletId: outlet.id, qty: '3.0000' }])
  })
})
