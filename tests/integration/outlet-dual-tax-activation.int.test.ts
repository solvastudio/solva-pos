import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { businessDate } from '~/lib/kernel'
import { createCategory, updateCategory } from '~/modules/catalog/public'
import {
  addTaxRate,
  createLegalEntity,
  createOutlet,
  createTenant,
  getTenantAuthMetadataBySlug,
  redeemInvite,
  updateLegalEntity,
  updateOutletTaxSettings,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { uniqueSlug } from './helpers/tenants'

describe('outlet PPN_PB1 activation & PKP rules (Phase 18)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('enforces PKP, PPN+PB1 rate presence, all-category tax, dualOnCreate, and PKP lock', async () => {
    const slug = uniqueSlug('dt-act')
    const email = `owner-${slug}@example.test`
    const created = await createTenant(
      { platformUserId: '01950000-0000-7000-8000-000000000001', email: 'op@example.test' },
      { name: 'DT Act', slug, ownerEmail: email, ownerDisplayName: 'Owner' },
    )
    const meta = await getTenantAuthMetadataBySlug(slug)
    await redeemInvite({
      tenantId: created.tenantId,
      tenantSlug: slug,
      authOrgId: meta!.authOrgId,
      email,
      code: created.ownerInvite.code,
      password: 'OwnerPassword123!',
    })
    const actor: IdentityAuthActor = {
      tenantId: created.tenantId,
      tenantSlug: slug,
      authOrgId: meta!.authOrgId,
      appUserId: created.ownerInvite.appUserId,
      permissions: new Set(PERMISSION_CODES),
      outletIds: null,
      roleCodes: ['OWNER'],
    }
    const le = await createLegalEntity(actor, { name: 'PT Non PKP', isPkp: false })
    const out = await createOutlet(actor, {
      legalEntityId: le.id,
      code: 'OUT1',
      name: 'Outlet 1',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'EXCLUSIVE',
      taxProfile: 'NONE',
    })

    const baseTax = {
      outletId: out.id,
      priceTaxMode: 'EXCLUSIVE' as const,
      cashRoundingUnit: 100 as const,
      serviceChargeEnabled: false,
      serviceChargeRate: '0',
      serviceChargeTaxable: true,
    }

    // 1. Non-PKP -> dualRequiresPkp
    await expect(
      updateOutletTaxSettings(actor, { ...baseTax, taxProfile: 'PPN_PB1' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.outlet.dualRequiresPkp',
    })

    // 2. PKP without PPN/PB1 rates -> dualRatesMissing
    await updateLegalEntity(actor, {
      id: le.id,
      name: le.name,
      isPkp: true,
      npwp: '012345678901234',
      pkpSince: '2026-01-01',
    })
    await expect(
      updateOutletTaxSettings(actor, { ...baseTax, taxProfile: 'PPN_PB1' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.tax.dualRatesMissing',
    })

    // 2b. Rates that only start in the future do not count
    await addTaxRate(actor, { taxCode: 'PPN', outletId: null, effectiveFrom: '2099-01-01', rate: '11' })
    await addTaxRate(actor, { taxCode: 'PB1', outletId: null, effectiveFrom: '2099-01-01', rate: '10' })
    await expect(
      updateOutletTaxSettings(actor, { ...baseTax, taxProfile: 'PPN_PB1' }),
    ).rejects.toMatchObject({ message: 'admin.settings.tax.dualRatesMissing' })

    // 3. Add rates in effect today, create untaxed category -> dualCategoriesMissing
    const today = businessDate(new Date().toISOString(), 'Asia/Jakarta', '00:00')
    await addTaxRate(actor, { taxCode: 'PPN', outletId: null, effectiveFrom: today, rate: '11' })
    await addTaxRate(actor, { taxCode: 'PB1', outletId: null, effectiveFrom: today, rate: '10' })
    const cat = await createCategory({
      tenantId: created.tenantId,
      appUserId: actor.appUserId,
      permissions: new Set(['catalog.view', 'catalog.manage']),
      outletIds: null,
    }, { name: 'Minuman' })

    await expect(
      updateOutletTaxSettings(actor, { ...baseTax, taxProfile: 'PPN_PB1' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.tax.dualCategoriesMissing',
      meta: { params: { count: '1', categories: 'Minuman' } },
    })

    // 4. Tax the category -> activation succeeds & audited
    await updateCategory(
      {
        tenantId: created.tenantId,
        appUserId: actor.appUserId,
        permissions: new Set(['catalog.view', 'catalog.manage']),
        outletIds: null,
      },
      { id: cat.id, taxCode: 'PB1' },
    )
    await updateOutletTaxSettings(actor, { ...baseTax, taxProfile: 'PPN_PB1' })

    await withTenant(created.tenantId, async (tx) => {
      const row = await tx.execute<{ tax_profile: string }>(
        sql`SELECT tax_profile FROM outlet WHERE id = ${out.id}::uuid`,
      )
      expect(row.rows[0]?.tax_profile).toBe('PPN_PB1')
      const audits = await tx.execute<Record<string, unknown>>(sql`
        SELECT * FROM audit_log WHERE tenant_id = ${created.tenantId}::uuid AND entity_id = ${out.id}
        ORDER BY occurred_at DESC LIMIT 1
      `)
      expect(JSON.stringify(audits.rows[0])).toContain('PPN_PB1')
    })

    // 5. createOutlet with PPN_PB1 -> dualOnCreate
    await expect(
      createOutlet(actor, {
        legalEntityId: le.id,
        code: 'OUT2',
        name: 'Outlet 2',
        timezone: 'Asia/Jakarta',
        dayCutoffTime: '00:00',
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN_PB1',
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.outlet.dualOnCreate',
    })

    // 6. Disable PKP while PPN_PB1 outlet active -> pkpInUseByPpnOutlet
    await expect(
      updateLegalEntity(actor, { id: le.id, name: le.name, isPkp: false }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.legalEntity.pkpInUseByPpnOutlet',
    })

    // 7. Downgrade PPN_PB1 -> PB1 succeeds
    await updateOutletTaxSettings(actor, { ...baseTax, taxProfile: 'PB1' })
    await withTenant(created.tenantId, async (tx) => {
      const row = await tx.execute<{ tax_profile: string }>(
        sql`SELECT tax_profile FROM outlet WHERE id = ${out.id}::uuid`,
      )
      expect(row.rows[0]?.tax_profile).toBe('PB1')
    })
  })
})
