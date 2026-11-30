import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import { listAudit, verifyTenantAuditChain } from '~/modules/audit/public'
import {
  __clearDeviceAuthCacheForTests,
  __clearTenantCacheForTests,
  createLegalEntity,
  createOutlet,
  createTenant,
  savePaymentMethod,
  updateLegalEntity,
  updateOutlet,
  updateOutletTaxSettings,
  updateReceiptSetting,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { __resetPushLimitsForTests } from '~/server/auth/rate-limit/push-limits'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenantReadOnly } from '~/server/db'
import { resetEnvForTests } from '~/server/env'
import { uniqueSlug } from './helpers/tenants'

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: idGen.newId(), email: 'op-aud-set@example.test' }

beforeEach(() => {
  resetEnvForTests()
  __clearTenantCacheForTests()
  __clearDeviceAuthCacheForTests()
  resetLimitersForTests()
  __resetPushLimitsForTests()
  resetCompositionForTests()
  composeServer()
})

afterAll(async () => {
  await closePools()
})

describe('settings entity audit specs (BR-AUD-004)', () => {
  it('audits legal_entity, outlet, outlet_receipt_setting, and payment_method diffs and skips no-op saves', async () => {
    const slug = uniqueSlug('audset')
    const created = await createTenant(testOp, {
      name: `AudSet ${slug}`,
      slug,
      ownerEmail: `owner-${slug}@example.test`,
      ownerDisplayName: 'Owner Set',
    })
    const actor: IdentityAuthActor = {
      tenantId: created.tenantId,
      tenantSlug: slug,
      authOrgId: 'org-audset',
      appUserId: created.ownerInvite.appUserId,
      outletIds: null,
      permissions: new Set(PERMISSION_CODES),
    }

    // 1. Create legal entity -> legal_entity.created
    const le = await createLegalEntity(actor, {
      name: 'PT Solva Test',
      npwp: null,
      isPkp: false,
      address: 'Jl. Merdeka 1',
    })

    // 2. Update only NPWP -> legal_entity.updated with only npwp changed
    const leUpdated = await updateLegalEntity(actor, {
      id: le.id,
      name: 'PT Solva Test',
      npwp: '012345678901234',
      isPkp: false,
      address: 'Jl. Merdeka 1',
    })

    // 3. No-op update -> no new audit row
    const countBeforeNoop = (await listAudit(actor)).total
    await updateLegalEntity(actor, {
      id: leUpdated.id,
      name: 'PT Solva Test',
      npwp: '012345678901234',
      isPkp: false,
      address: 'Jl. Merdeka 1',
    })
    expect((await listAudit(actor)).total).toBe(countBeforeNoop)

    // 4. Create outlet -> outlet.created with outlet_id
    const out = await createOutlet(actor, {
      legalEntityId: le.id,
      code: 'OUT1',
      name: 'Outlet Satu',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'INCLUSIVE',
      taxProfile: 'NONE',
    })

    // 5. Update timezone -> outlet.updated with before/after timezone
    await updateOutlet(actor, {
      id: out.id,
      timezone: 'Asia/Makassar',
    })

    // 6. Save & update receipt setting -> outlet_receipt_setting with root_entity_type='outlet'
    await updateReceiptSetting(actor, {
      outletId: out.id,
      receiptLocale: 'id-ID',
      headerText: 'Selamat Datang',
      footerText: 'Terima Kasih',
    })
    await updateReceiptSetting(actor, {
      outletId: out.id,
      receiptLocale: 'id-ID',
      headerText: 'Selamat Datang V2',
      footerText: 'Terima Kasih',
    })

    // 7. Create & update payment method -> payment_method.created / updated
    const pm = await savePaymentMethod(actor, {
      code: 'QRIS',
      name: 'QRIS Statis',
      kind: 'NON_CASH',
      requiresReference: true,
      sortOrder: 2,
      isActive: true,
    })
    await savePaymentMethod(actor, {
      id: pm.id,
      expectedVersion: pm.version,
      code: 'QRIS',
      name: 'QRIS Dinamis',
      kind: 'NON_CASH',
      requiresReference: true,
      sortOrder: 2,
      isActive: true,
    })

    // Rounding and service charge changes must be audited even when the tax profile stays the same.
    const baselineTax = {
      outletId: out.id,
      taxProfile: 'NONE',
      priceTaxMode: 'INCLUSIVE',
      cashRoundingUnit: 100,
      serviceChargeEnabled: false,
      serviceChargeRate: '0',
      serviceChargeTaxable: true,
    } as const
    await updateOutletTaxSettings(actor, baselineTax)
    const countBeforeServiceCharge = (await listAudit(actor)).total
    await updateOutletTaxSettings(actor, { ...baselineTax, serviceChargeEnabled: true, serviceChargeRate: '5' })
    await updateOutletTaxSettings(actor, { ...baselineTax, cashRoundingUnit: 500, serviceChargeEnabled: true, serviceChargeRate: '5' })
    expect((await listAudit(actor)).total).toBe(countBeforeServiceCharge + 2)
    // Saving identical settings again writes nothing.
    await updateOutletTaxSettings(actor, { ...baselineTax, cashRoundingUnit: 500, serviceChargeEnabled: true, serviceChargeRate: '5' })
    expect((await listAudit(actor)).total).toBe(countBeforeServiceCharge + 2)

    const all = await withTenantReadOnly(created.tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT action, entity_type, entity_label, outlet_id, root_entity_type, root_entity_id, before_data, after_data
            FROM audit_log ORDER BY chain_seq`,
      )
      return res.rows as Array<Record<string, unknown>>
    })

    expect(all.find((r) => r.action === 'legal_entity.created')).toMatchObject({
      entity_type: 'legal_entity',
      entity_label: 'PT Solva Test',
    })
    expect(all.find((r) => r.action === 'legal_entity.updated')).toMatchObject({
      before_data: { npwp: null },
      after_data: { npwp: '012345678901234' },
    })
    expect(all.find((r) => r.action === 'outlet.created')).toMatchObject({
      outlet_id: out.id,
      entity_label: 'Outlet Satu',
    })
    expect(all.find((r) => r.action === 'outlet.updated')).toMatchObject({
      before_data: { timezone: 'Asia/Jakarta' },
      after_data: { timezone: 'Asia/Makassar' },
    })
    expect(
      all.filter((r) => r.action === 'outlet_receipt_setting.updated').at(-1),
    ).toMatchObject({
      root_entity_type: 'outlet',
      root_entity_id: out.id,
      before_data: { header: 'Selamat Datang' },
      after_data: { header: 'Selamat Datang V2' },
    })
    expect(all.find((r) => r.action === 'payment_method.created')).toMatchObject({
      entity_label: 'QRIS Statis',
    })
    expect(all.find((r) => r.action === 'payment_method.updated')).toMatchObject({
      entity_label: 'QRIS Dinamis',
      before_data: { name: 'QRIS Statis' },
      after_data: { name: 'QRIS Dinamis' },
    })

    const outletUpdates = all.filter((r) => r.action === 'outlet.updated')
    expect(outletUpdates.at(-2)).toMatchObject({
      before_data: { serviceChargeEnabled: false, serviceChargeRate: '0' },
      after_data: { serviceChargeEnabled: true, serviceChargeRate: '5' },
    })
    expect(outletUpdates.at(-1)).toMatchObject({
      before_data: { cashRoundingUnit: 100 },
      after_data: { cashRoundingUnit: 500 },
    })
    // Only the changed fields are recorded.
    expect(outletUpdates.at(-1)!.after_data).not.toHaveProperty('taxProfile')

    // 8. Chain intact
    expect((await verifyTenantAuditChain(actor)).ok).toBe(true)
  })

  it('audits outlet address and contact changes and payment method reference and sort order changes', async () => {
    const slug = uniqueSlug('audset2')
    const created = await createTenant(testOp, {
      name: `AudSet2 ${slug}`,
      slug,
      ownerEmail: `owner-${slug}@example.test`,
      ownerDisplayName: 'Owner Set2',
    })
    const actor: IdentityAuthActor = {
      tenantId: created.tenantId,
      tenantSlug: slug,
      authOrgId: 'org-audset2',
      appUserId: created.ownerInvite.appUserId,
      outletIds: null,
      permissions: new Set(PERMISSION_CODES),
    }

    const le = await createLegalEntity(actor, { name: 'PT Dua', npwp: null, isPkp: false })
    const out = await createOutlet(actor, {
      legalEntityId: le.id,
      code: 'OUT2',
      name: 'Outlet Dua',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'INCLUSIVE',
      taxProfile: 'NONE',
    })

    // Outlet: set both, change only the address, change only the contact number.
    await updateOutlet(actor, { id: out.id, address: 'Jl. Lama 1', phone: '0361111111' })
    await updateOutlet(actor, { id: out.id, address: 'Jl. Baru 2' })
    await updateOutlet(actor, { id: out.id, phone: '0361222222' })

    // Saving the same values again writes nothing.
    const countBeforeNoop = (await listAudit(actor)).total
    await updateOutlet(actor, { id: out.id, address: 'Jl. Baru 2', phone: '0361222222' })
    expect((await listAudit(actor)).total).toBe(countBeforeNoop)

    // Payment method: toggle "reference required", then change only the sort order.
    const pm = await savePaymentMethod(actor, {
      code: 'QRIS2',
      name: 'QRIS Dua',
      kind: 'NON_CASH',
      requiresReference: true,
      sortOrder: 2,
      isActive: true,
    })
    const pmV2 = await savePaymentMethod(actor, {
      id: pm.id,
      expectedVersion: pm.version,
      code: 'QRIS2',
      name: 'QRIS Dua',
      kind: 'NON_CASH',
      requiresReference: false,
      sortOrder: 2,
      isActive: true,
    })
    await savePaymentMethod(actor, {
      id: pm.id,
      expectedVersion: pmV2.version,
      code: 'QRIS2',
      name: 'QRIS Dua',
      kind: 'NON_CASH',
      requiresReference: false,
      sortOrder: 5,
      isActive: true,
    })

    const rows = await withTenantReadOnly(created.tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT action, before_data, after_data FROM audit_log
            WHERE action IN ('outlet.updated', 'payment_method.updated') ORDER BY chain_seq`,
      )
      return res.rows as Array<{
        action: string
        before_data: Record<string, unknown> | null
        after_data: Record<string, unknown> | null
      }>
    })

    const outletRows = rows.filter((r) => r.action === 'outlet.updated')
    expect(outletRows).toHaveLength(3)
    expect(outletRows[0]).toMatchObject({
      before_data: { address: null, contactNumber: null },
      after_data: { address: 'Jl. Lama 1', contactNumber: '0361111111' },
    })
    expect(outletRows[1]).toMatchObject({
      before_data: { address: 'Jl. Lama 1' },
      after_data: { address: 'Jl. Baru 2' },
    })
    expect(outletRows[1]!.after_data).not.toHaveProperty('contactNumber')
    expect(outletRows[2]).toMatchObject({
      before_data: { contactNumber: '0361111111' },
      after_data: { contactNumber: '0361222222' },
    })
    expect(outletRows[2]!.after_data).not.toHaveProperty('address')

    const paymentRows = rows.filter((r) => r.action === 'payment_method.updated')
    expect(paymentRows).toHaveLength(2)
    expect(paymentRows[0]).toMatchObject({
      before_data: { requiresReference: true },
      after_data: { requiresReference: false },
    })
    expect(paymentRows[1]).toMatchObject({
      before_data: { sortOrder: 2 },
      after_data: { sortOrder: 5 },
    })

    expect((await verifyTenantAuditChain(actor)).ok).toBe(true)
  })
})
