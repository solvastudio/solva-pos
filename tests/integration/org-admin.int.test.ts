import { webcrypto } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import {
  createLegalEntity,
  createOutlet,
  createTenant,
  getOutletFullSettings,
  getTenantAuthMetadataBySlug,
  listLegalEntities,
  listOutletOptions,
  listOutlets,
  listPaymentMethods,
  redeemInvite,
  updateLegalEntity,
  updateOutlet,
  updateReceiptSetting,
  uploadOutletLogo,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
import { AppError } from '~/server/error-classify'
import { closePools } from '~/server/db'
import { ownerClient, withClient } from './helpers/db'
import { uniqueSlug } from './helpers/tenants'

const testIdGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: testIdGen.newId(), email: 'op-org@example.test' }

async function setupActiveOwnerActor(slug: string, name: string): Promise<{
  tenantId: string
  authOrgId: string
  actor: IdentityAuthActor
}> {
  const email = `owner-${slug}@example.test`
  const created = await createTenant(testOp, {
    name,
    slug,
    ownerEmail: email,
    ownerDisplayName: 'Owner',
  })
  const meta = await getTenantAuthMetadataBySlug(slug)
  await redeemInvite({
    tenantId: created.tenantId,
    tenantSlug: slug,
    authOrgId: meta!.authOrgId,
    email,
    code: created.ownerInvite.code,
    password: 'OwnerPassword123!',
  })
  return {
    tenantId: created.tenantId,
    authOrgId: meta!.authOrgId,
    actor: {
      tenantId: created.tenantId,
      tenantSlug: slug,
      authOrgId: meta!.authOrgId,
      appUserId: created.ownerInvite.appUserId,
      permissions: new Set(PERMISSION_CODES),
      outletIds: null,
      roleCodes: ['OWNER'],
    },
  }
}

describe('org-admin integration (legal entities, outlets, scopes, tenant isolation)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('enforces NPWP/PKP rules, required priceTaxMode, and single writeMaster version for outlet + receipt setting', async () => {
    const t = await setupActiveOwnerActor(uniqueSlug('org1'), 'Org One')

    // isPkp without NPWP is rejected.
    await expect(
      createLegalEntity(t.actor, { name: 'PT Gagal', isPkp: true, npwp: null }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })

    // 15-digit and 16-digit NPWPs are accepted (punctuation stripped).
    const nonPkp = await createLegalEntity(t.actor, {
      name: 'PT Non PKP',
      npwp: '01.234.567.8-901.234',
      isPkp: false,
    })
    expect(nonPkp.npwp).toBe('012345678901234')

    // Duplicate NPWP rejected.
    await expect(
      createLegalEntity(t.actor, {
        name: 'PT Dup NPWP',
        npwp: '012345678901234',
        isPkp: false,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', message: 'admin.settings.legalEntity.npwpTaken' })

    const pkp = await createLegalEntity(t.actor, {
      name: 'PT PKP Jaya',
      npwp: '1234567890123456',
      isPkp: true,
      pkpSince: '2026-01-01',
    })
    expect(pkp.npwp).toBe('1234567890123456')

    // Outlet with PPN under non-PKP entity is rejected.
    await expect(
      createOutlet(t.actor, {
        legalEntityId: nonPkp.id,
        code: 'OUT01',
        name: 'Outlet Satu',
        timezone: 'Asia/Jakarta',
        dayCutoffTime: '00:00',
        priceTaxMode: 'INCLUSIVE',
        taxProfile: 'PPN',
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.outlet.ppnRequiresPkp',
    })

    // Missing priceTaxMode is rejected (no default).
    await expect(
      createOutlet(t.actor, {
        legalEntityId: pkp.id,
        code: 'OUT01',
        name: 'Outlet Satu',
        timezone: 'Asia/Jakarta',
        dayCutoffTime: '00:00',
        priceTaxMode: undefined as unknown as 'INCLUSIVE',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })

    const out01 = await createOutlet(t.actor, {
      legalEntityId: pkp.id,
      code: 'OUT01',
      name: 'Outlet Satu',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '04:00',
      priceTaxMode: 'INCLUSIVE',
      taxProfile: 'PPN',
    })

    // Duplicate outlet code rejected.
    await expect(
      createOutlet(t.actor, {
        legalEntityId: pkp.id,
        code: 'OUT01',
        name: 'Outlet Duplikat',
        timezone: 'Asia/Jakarta',
        dayCutoffTime: '00:00',
        priceTaxMode: 'EXCLUSIVE',
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.outlet.codeTaken',
    })

    // Single writeMaster version stamped on both outlet and outlet_receipt_setting.
    await withClient(ownerClient, async (client) => {
      await client.query('BEGIN')
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [t.tenantId])
      const res = await client.query(
        `SELECT o.version AS o_ver, r.version AS r_ver, r.receipt_locale
           FROM outlet o
           JOIN outlet_receipt_setting r ON r.tenant_id = o.tenant_id AND r.outlet_id = o.id
          WHERE o.id = $1`,
        [out01.id],
      )
      await client.query('COMMIT')
      expect(res.rows[0].o_ver).toBe(res.rows[0].r_ver)
      expect(Number(res.rows[0].o_ver)).toBe(out01.version)
      expect(res.rows[0].receipt_locale).toBe('id-ID')
    })

    // Cannot disable PKP while an outlet uses PPN.
    await expect(
      updateLegalEntity(t.actor, {
        id: pkp.id,
        name: pkp.name,
        npwp: pkp.npwp,
        isPkp: false,
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.legalEntity.pkpInUseByPpnOutlet',
    })
  })

  it('enforces Manager per-outlet scope and tenant isolation', async () => {
    const tA = await setupActiveOwnerActor(uniqueSlug('orga'), 'Tenant A')
    const tB = await setupActiveOwnerActor(uniqueSlug('orgb'), 'Tenant B')

    const entA = await createLegalEntity(tA.actor, {
      name: 'Ent A',
      npwp: '111111111111111',
      isPkp: true,
    })
    const out01 = await createOutlet(tA.actor, {
      legalEntityId: entA.id,
      code: 'OUT01',
      name: 'Outlet 01',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'INCLUSIVE',
    })
    const out02 = await createOutlet(tA.actor, {
      legalEntityId: entA.id,
      code: 'OUT02',
      name: 'Outlet 02',
      timezone: 'Asia/Makassar',
      dayCutoffTime: '00:00',
      priceTaxMode: 'EXCLUSIVE',
    })

    const managerActor: IdentityAuthActor = {
      ...tA.actor,
      permissions: new Set(['org.manage']),
      outletIds: [out01.id],
      roleCodes: ['MANAGER'],
    }

    // Scoped list shows only OUT01.
    const mgrOutlets = await listOutlets(managerActor)
    expect(mgrOutlets.map((o) => o.code)).toEqual(['OUT01'])

    // Manager can update OUT01, cannot mutate its code.
    const updated01 = await updateOutlet(managerActor, {
      id: out01.id,
      name: 'Outlet 01 Renamed',
      dayCutoffTime: '05:00',
    })
    expect(updated01.name).toBe('Outlet 01 Renamed')
    await expect(
      updateOutlet(managerActor, { id: out01.id, code: 'OUT99' }),
    ).rejects.toBeInstanceOf(AppError)

    // Manager cannot update OUT02, create outlet, or create legal entity.
    await expect(
      updateOutlet(managerActor, { id: out02.id, name: 'No Access' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      createOutlet(managerActor, {
        legalEntityId: entA.id,
        code: 'OUT03',
        name: 'No Create',
        timezone: 'Asia/Jakarta',
        dayCutoffTime: '00:00',
        priceTaxMode: 'INCLUSIVE',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      createLegalEntity(managerActor, { name: 'Forbidden Ent', isPkp: false }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Tenant B cannot see or mutate Tenant A entities/outlets.
    expect(await listLegalEntities(tB.actor)).toEqual([])
    await expect(
      updateOutlet(tB.actor, { id: out01.id, name: 'Cross Tenant' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  })

  it('separates org.manage from user.manage while both can read the outlet and legal entity lists', async () => {
    const t = await setupActiveOwnerActor(uniqueSlug('orgp'), 'Org Perm')
    const ent = await createLegalEntity(t.actor, {
      name: 'Ent Perm',
      npwp: '222222222222222',
      isPkp: true,
    })
    const out = await createOutlet(t.actor, {
      legalEntityId: ent.id,
      code: 'OUT01',
      name: 'Outlet 01',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'INCLUSIVE',
    })

    const userOnly: IdentityAuthActor = {
      ...t.actor,
      permissions: new Set(['user.manage']),
      roleCodes: ['CUSTOM'],
    }
    const orgOnly: IdentityAuthActor = {
      ...t.actor,
      permissions: new Set(['org.manage']),
      roleCodes: ['CUSTOM'],
    }
    const neither: IdentityAuthActor = {
      ...t.actor,
      permissions: new Set(['report.view']),
      roleCodes: ['CUSTOM'],
    }

    // The lists feed the Users page (user.manage) and the Settings page (org.manage).
    expect((await listOutlets(userOnly)).map((o) => o.code)).toEqual(['OUT01'])
    expect((await listOutlets(orgOnly)).map((o) => o.code)).toEqual(['OUT01'])
    expect(await listLegalEntities(userOnly)).toHaveLength(1)
    expect(await listLegalEntities(orgOnly)).toHaveLength(1)
    await expect(listOutlets(neither)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listLegalEntities(neither)).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // user.manage alone must not change organisation data.
    await expect(updateOutlet(userOnly, { id: out.id, name: 'Nope' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    await expect(
      createOutlet(userOnly, {
        legalEntityId: ent.id,
        code: 'OUT02',
        name: 'Nope',
        timezone: 'Asia/Jakarta',
        dayCutoffTime: '00:00',
        priceTaxMode: 'INCLUSIVE',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      createLegalEntity(userOnly, { name: 'Nope', isPkp: false }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // org.manage alone can.
    const renamed = await updateOutlet(orgOnly, { id: out.id, name: 'Outlet Renamed' })
    expect(renamed.name).toBe('Outlet Renamed')
  })

  it('requires org.manage for outlet settings, payment methods and logo upload', async () => {
    const t = await setupActiveOwnerActor(uniqueSlug('orgs'), 'Org Settings')
    const ent = await createLegalEntity(t.actor, {
      name: 'Ent Settings',
      npwp: '333333333333333',
      isPkp: true,
    })
    const out = await createOutlet(t.actor, {
      legalEntityId: ent.id,
      code: 'OUT01',
      name: 'Outlet 01',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'INCLUSIVE',
    })

    const userOnly: IdentityAuthActor = {
      ...t.actor,
      permissions: new Set(['user.manage']),
      roleCodes: ['CUSTOM'],
    }
    const orgOnly: IdentityAuthActor = {
      ...t.actor,
      permissions: new Set(['org.manage']),
      roleCodes: ['CUSTOM'],
    }
    const receiptInput = {
      outletId: out.id,
      receiptLocale: 'id-ID' as const,
      headerText: null,
      footerText: null,
    }

    // user.manage alone is rejected on every settings surface.
    await expect(getOutletFullSettings(userOnly, out.id)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    await expect(updateReceiptSetting(userOnly, receiptInput)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    await expect(listPaymentMethods(userOnly)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      uploadOutletLogo(userOnly, { outletId: out.id, base64Data: 'AAAAAAAA' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // org.manage alone can read and write them.
    await expect(getOutletFullSettings(orgOnly, out.id)).resolves.toMatchObject({
      tax: expect.anything(),
    })
    expect((await listPaymentMethods(orgOnly)).length).toBeGreaterThan(0)
    await expect(updateReceiptSetting(orgOnly, receiptInput)).resolves.toHaveProperty('version')
  })

  it('lets any signed-in member list outlet options, limited to their own outlets', async () => {
    const t = await setupActiveOwnerActor(uniqueSlug('orgo'), 'Org Options')
    const ent = await createLegalEntity(t.actor, {
      name: 'Ent Options',
      npwp: '444444444444444',
      isPkp: true,
    })
    const makeOutlet = (code: string, name: string) =>
      createOutlet(t.actor, {
        legalEntityId: ent.id,
        code,
        name,
        timezone: 'Asia/Jakarta',
        dayCutoffTime: '00:00',
        priceTaxMode: 'INCLUSIVE',
      })
    const out1 = await makeOutlet('OUT01', 'Outlet 01')
    await makeOutlet('OUT02', 'Outlet 02')

    // report.view only: no user.manage or org.manage, like the Warehouse and Accountant roles.
    const scoped: IdentityAuthActor = {
      ...t.actor,
      permissions: new Set(['report.view']),
      outletIds: [out1.id],
      roleCodes: ['CUSTOM'],
    }
    const wide: IdentityAuthActor = { ...scoped, outletIds: null }
    const unscoped: IdentityAuthActor = { ...scoped, outletIds: undefined }

    // Only id, code, name and isActive, and only the actor's own outlets.
    expect(await listOutletOptions(scoped)).toEqual([
      { id: out1.id, code: 'OUT01', name: 'Outlet 01', isActive: true },
    ])
    // Tenant-wide access sees every outlet.
    expect((await listOutletOptions(wide)).map((o) => o.code)).toEqual(['OUT01', 'OUT02'])
    // A missing scope fails closed.
    expect(await listOutletOptions(unscoped)).toEqual([])

    // The full outlet list still needs user.manage or org.manage.
    await expect(listOutlets(scoped)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('enforces case-insensitive unique and non-reserved outlet names per tenant (BR-TNT-005)', async () => {
    const t = await setupActiveOwnerActor(uniqueSlug('orgn'), 'Org Names')
    const ent = await createLegalEntity(t.actor, {
      name: 'Ent Names',
      npwp: '555555555555555',
      isPkp: true,
    })

    const baseInput = {
      legalEntityId: ent.id,
      timezone: 'Asia/Jakarta' as const,
      dayCutoffTime: '00:00',
      priceTaxMode: 'INCLUSIVE' as const,
    }

    const kuta = await createOutlet(t.actor, { ...baseInput, code: 'KUTA1', name: 'Kuta' })

    // Case-insensitive duplicate rejected.
    await expect(
      createOutlet(t.actor, { ...baseInput, code: 'KUTA2', name: 'kuta' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', message: 'admin.settings.outlet.nameTaken' })

    // Inactive outlet still reserves its name.
    await updateOutlet(t.actor, { id: kuta.id, isActive: false })
    await expect(
      createOutlet(t.actor, { ...baseInput, code: 'KUTA3', name: 'KUTA' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', message: 'admin.settings.outlet.nameTaken' })

    // Reserved CSV column name rejected.
    await expect(
      createOutlet(t.actor, { ...baseInput, code: 'RES1', name: 'SKU_CODE' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.outlet.nameReserved',
    })

    // Renaming the same outlet only by letter case is allowed.
    const renamed = await updateOutlet(t.actor, { id: kuta.id, name: 'KUTA' })
    expect(renamed.name).toBe('KUTA')

    // Renaming another outlet to match Kuta's name is rejected.
    const ubud = await createOutlet(t.actor, { ...baseInput, code: 'UBUD1', name: 'Ubud' })
    await expect(updateOutlet(t.actor, { id: ubud.id, name: 'Kuta' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.outlet.nameTaken',
    })
  })
})
