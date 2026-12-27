import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { createIdGenerator } from '../../../src/lib/kernel'
import { barcodeKey } from '../../../src/modules/catalog/shared'
import {
  __clearDeviceAuthCacheForTests,
  __clearTenantCacheForTests,
  addTaxRate,
  createInvite,
  createLegalEntity,
  createOutlet,
  createPairingCode,
  createRegister,
  createTenant,
  getTenantAuthMetadataBySlug,
  listRolesWithPermissions,
  redeemInvite,
  updateOutletTaxSettings,
  type IdentityAuthActor,
} from '../../../src/modules/identity/public'
import { PERMISSION_CODES } from '../../../src/modules/identity/shared'
import { writeMaster } from '../../../src/modules/sync/public'
import { composeServer } from '../../../src/server/composition'
import { withTenant } from '../../../src/server/db'

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const b = new Uint32Array(1)
    webcrypto.getRandomValues(b)
    return b[0]!
  },
})

function jakartaToday(): string {
  return new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10)
}

export const DUAL_TAX_CASHIER_NAME = 'Dewi'
export const DUAL_TAX_CASHIER_USERNAME = 'dewi'
export const DUAL_TAX_CASHIER_PIN = '482915'
export const DUAL_TAX_PRODUCTS = {
  nasi: { code: 'NASI', name: 'Nasi', barcode: '8991110000011', price: 20_000, taxCode: 'PB1' as const },
  airBotol: { code: 'AIRBOTOL', name: 'Air Botol', barcode: '8991110000028', price: 10_000, taxCode: 'PPN' as const },
} as const

export interface DualTaxTenant {
  tenantId: string
  slug: string
  ownerActor: IdentityAuthActor
  outletId: string
  reg1Id: string
}

export async function createDualTaxTenant(prefix: string): Promise<DualTaxTenant> {
  composeServer()
  const slug = `${prefix}-${idGen.newId().slice(-8)}`.toLowerCase()
  const ownerEmail = `owner-${slug}@example.test`
  const created = await createTenant(
    { platformUserId: idGen.newId(), email: `op-${slug}@example.test` },
    { name: `Dual ${slug}`, slug, ownerEmail, ownerDisplayName: 'Owner Dual' },
  )
  __clearTenantCacheForTests()
  __clearDeviceAuthCacheForTests()
  const meta = await getTenantAuthMetadataBySlug(slug)
  await redeemInvite({
    tenantId: created.tenantId,
    tenantSlug: slug,
    authOrgId: meta!.authOrgId,
    email: ownerEmail,
    code: created.ownerInvite.code,
    password: 'Password123!',
  })
  const ownerActor: IdentityAuthActor = {
    tenantId: created.tenantId,
    tenantSlug: slug,
    authOrgId: meta!.authOrgId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(PERMISSION_CODES),
    outletIds: null,
    roleCodes: ['OWNER'],
  }

  const le = await createLegalEntity(ownerActor, { name: 'PT Dual Uji', isPkp: true, npwp: '012345678901234' })
  const outlet = await createOutlet(ownerActor, {
    legalEntityId: le.id,
    code: 'OUT01',
    name: 'Outlet Dual',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'EXCLUSIVE',
  })

  await addTaxRate(ownerActor, {
    taxCode: 'PPN',
    outletId: null,
    effectiveFrom: jakartaToday(),
    rate: '11',
  })
  await addTaxRate(ownerActor, {
    taxCode: 'PB1',
    outletId: null,
    effectiveFrom: jakartaToday(),
    rate: '10',
  })

  await seedDualTaxCatalog(created.tenantId, ownerActor.appUserId)

  await updateOutletTaxSettings(ownerActor, {
    outletId: outlet.id,
    taxProfile: 'PPN_PB1',
    priceTaxMode: 'EXCLUSIVE',
    cashRoundingUnit: 100,
    serviceChargeEnabled: false,
    serviceChargeRate: '0',
    serviceChargeTaxable: true,
  })

  const reg1 = await createRegister(ownerActor, {
    outletId: outlet.id,
    code: 'POS01',
    name: 'Kasir 1',
    registerType: 'CASHIER',
    invoicePrefix: 'OUT01-POS01',
  })

  const roles = await listRolesWithPermissions(ownerActor)
  const cashierRole = roles.find((r) => r.code === 'CASHIER')!
  const cashierEmail = `dewi-${slug}@example.test`
  const cashierInvite = await createInvite(ownerActor, {
    email: cashierEmail,
    displayName: DUAL_TAX_CASHIER_NAME,
    username: DUAL_TAX_CASHIER_USERNAME,
    roleId: cashierRole.id,
    outletIds: [outlet.id],
  })
  await redeemInvite({
    tenantId: created.tenantId,
    tenantSlug: slug,
    authOrgId: meta!.authOrgId,
    email: cashierEmail,
    code: cashierInvite.code,
    password: 'StaffPassword123!',
    pin: DUAL_TAX_CASHIER_PIN,
  })

  return {
    tenantId: created.tenantId,
    slug,
    ownerActor,
    outletId: outlet.id,
    reg1Id: reg1.id,
  }
}

export async function dualTaxPairingCode(t: DualTaxTenant, registerId: string): Promise<string> {
  const res = await createPairingCode(t.ownerActor, registerId)
  return res.code
}

async function seedDualTaxCatalog(tenantId: string, actorUserId: string): Promise<void> {
  const nowIso = new Date().toISOString()
  const catPb1Id = idGen.newId()
  const catPpnId = idGen.newId()
  const pcsId = idGen.newId()

  await withTenant(tenantId, async (tx) => {
    await writeMaster(tx, { actorUserId }, async (w) => {
      await tx.execute(sql`
        INSERT INTO category (id, tenant_id, version, created_at, updated_at, created_by, updated_by, name, tax_code, sort_order)
        VALUES
          (${catPb1Id}::uuid, ${w.tenantId}::uuid, ${w.version}, ${nowIso}::timestamptz, ${nowIso}::timestamptz, ${w.actorUserId}::uuid, ${w.actorUserId}::uuid, 'Makanan', 'PB1', 0),
          (${catPpnId}::uuid, ${w.tenantId}::uuid, ${w.version}, ${nowIso}::timestamptz, ${nowIso}::timestamptz, ${w.actorUserId}::uuid, ${w.actorUserId}::uuid, 'Kemasan', 'PPN', 1)
      `)
      await tx.execute(sql`
        INSERT INTO uom (id, tenant_id, version, created_at, updated_at, created_by, updated_by, code, name, allow_fraction)
        VALUES (${pcsId}::uuid, ${w.tenantId}::uuid, ${w.version}, ${nowIso}::timestamptz, ${nowIso}::timestamptz, ${w.actorUserId}::uuid, ${w.actorUserId}::uuid, 'pcs', 'Pieces', false)
      `)
      for (const p of Object.values(DUAL_TAX_PRODUCTS)) {
        const catId = p.taxCode === 'PB1' ? catPb1Id : catPpnId
        const productId = idGen.newId()
        const skuId = idGen.newId()
        const skuUomId = idGen.newId()
        const barcodeId = idGen.newId()
        const priceId = idGen.newId()
        await tx.execute(sql`
          INSERT INTO product (id, tenant_id, version, created_at, updated_at, created_by, updated_by, category_id, code, name, product_type, has_variants, base_uom_id, sort_order)
          VALUES (${productId}::uuid, ${w.tenantId}::uuid, ${w.version}, ${nowIso}::timestamptz, ${nowIso}::timestamptz, ${w.actorUserId}::uuid, ${w.actorUserId}::uuid, ${catId}::uuid, ${p.code}, ${p.name}, 'RETAIL', false, ${pcsId}::uuid, 0)
        `)
        await tx.execute(sql`
          INSERT INTO sku (id, tenant_id, version, created_at, updated_at, created_by, updated_by, product_id, sku_code, variant_label, is_default, is_active, sort_order)
          VALUES (${skuId}::uuid, ${w.tenantId}::uuid, ${w.version}, ${nowIso}::timestamptz, ${nowIso}::timestamptz, ${w.actorUserId}::uuid, ${w.actorUserId}::uuid, ${productId}::uuid, ${p.code}, NULL, true, true, 0)
        `)
        await tx.execute(sql`
          INSERT INTO sku_uom (id, tenant_id, version, created_at, updated_at, created_by, updated_by, sku_id, uom_id, conversion_factor, is_base)
          VALUES (${skuUomId}::uuid, ${w.tenantId}::uuid, ${w.version}, ${nowIso}::timestamptz, ${nowIso}::timestamptz, ${w.actorUserId}::uuid, ${w.actorUserId}::uuid, ${skuId}::uuid, ${pcsId}::uuid, 1, true)
        `)
        await tx.execute(sql`
          INSERT INTO sku_uom_barcode (id, tenant_id, version, created_at, updated_at, created_by, updated_by, sku_uom_id, barcode, barcode_key, is_primary, sort_order)
          VALUES (${barcodeId}::uuid, ${w.tenantId}::uuid, ${w.version}, ${nowIso}::timestamptz, ${nowIso}::timestamptz, ${w.actorUserId}::uuid, ${w.actorUserId}::uuid, ${skuUomId}::uuid, ${p.barcode}, ${barcodeKey(p.barcode)}, true, 0)
        `)
        await tx.execute(sql`
          INSERT INTO price_entry (id, tenant_id, version, created_at, updated_at, created_by, updated_by, sku_id, uom_id, outlet_id, price, currency)
          VALUES (${priceId}::uuid, ${w.tenantId}::uuid, ${w.version}, ${nowIso}::timestamptz, ${nowIso}::timestamptz, ${w.actorUserId}::uuid, ${w.actorUserId}::uuid, ${skuId}::uuid, ${pcsId}::uuid, NULL, ${p.price}, 'IDR')
        `)
      }
    })
  })
}
