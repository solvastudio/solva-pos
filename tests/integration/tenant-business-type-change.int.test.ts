import { webcrypto } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import {
  BusinessTypeChangeBlockedError,
  createLegalEntity,
  createOutlet,
  createRegister,
  createTenant,
  getTenantAuthMetadataBySlug,
  setTenantBusinessType,
  updateRegister,
  type PlatformOperatorActor,
} from '~/modules/identity/public'
import { closePools } from '~/server/db'
import { bootstrapIdentityTenant } from './helpers/identity-actor'
import { ownerClient, withClient } from './helpers/db'
import { uniqueSlug } from './helpers/tenants'

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const op: PlatformOperatorActor = { platformUserId: idGen.newId(), email: 'op-bt@example.test' }
const noBills = { countOpenBills: async () => 0 }

async function inTenant<T>(
  tenantId: string,
  fn: (query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>) => Promise<T>,
): Promise<T> {
  return withClient(ownerClient, async (client) => {
    await client.query('BEGIN')
    try {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
      return await fn((sql, params) => client.query(sql, params))
    } finally {
      await client.query('ROLLBACK')
    }
  })
}

describe('tenant business type: creation, change and blocking', () => {
  afterAll(async () => {
    await closePools()
  })

  it('stores BOTH by default and seeds the WAITER role only unless the tenant is RETAIL', async () => {
    const both = await createTenant(op, {
      name: 'Both Shop',
      slug: uniqueSlug('bt-both'),
      ownerEmail: 'o1@example.test',
      ownerDisplayName: 'Owner',
    })
    const retail = await createTenant(op, {
      name: 'Retail Shop',
      slug: uniqueSlug('bt-retail'),
      ownerEmail: 'o2@example.test',
      ownerDisplayName: 'Owner',
      businessType: 'RETAIL',
    })

    const bothRoles = await inTenant(both.tenantId, async (q) => {
      const t = await q('SELECT business_type FROM tenant WHERE id = $1', [both.tenantId])
      expect(t.rows[0]!.business_type).toBe('BOTH')
      return (await q('SELECT code FROM role')).rows.map((r) => r.code)
    })
    const retailRoles = await inTenant(retail.tenantId, async (q) => {
      const t = await q('SELECT business_type FROM tenant WHERE id = $1', [retail.tenantId])
      expect(t.rows[0]!.business_type).toBe('RETAIL')
      return (await q('SELECT code FROM role')).rows.map((r) => r.code)
    })

    expect(bothRoles).toContain('WAITER')
    expect(retailRoles).not.toContain('WAITER')
    expect(retailRoles).toEqual(expect.arrayContaining(['OWNER', 'MANAGER', 'CASHIER']))
  })

  it('rejects an unknown type on create and on change', async () => {
    await expect(
      createTenant(op, {
        name: 'Bad Type',
        slug: uniqueSlug('bt-bad'),
        ownerEmail: 'o3@example.test',
        ownerDisplayName: 'Owner',
        businessType: 'SHOP' as never,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })

    const t = await createTenant(op, {
      name: 'Change Bad',
      slug: uniqueSlug('bt-chg-bad'),
      ownerEmail: 'o4@example.test',
      ownerDisplayName: 'Owner',
    })
    await expect(
      setTenantBusinessType(op, t.tenantId, 'SHOP', noBills),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  })

  it('gives a RETAIL tenant the WAITER role when it leaves RETAIL, once, with its permissions', async () => {
    const t = await createTenant(op, {
      name: 'Back To Fnb',
      slug: uniqueSlug('bt-waiter'),
      ownerEmail: 'o8@example.test',
      ownerDisplayName: 'Owner',
      businessType: 'RETAIL',
    })
    const waiterRoles = (tenantId: string) =>
      inTenant(tenantId, async (q) => {
        const roles = await q("SELECT id, is_system FROM role WHERE code = 'WAITER'")
        const perms = await q(
          "SELECT permission_code FROM role_permission rp JOIN role r ON r.id = rp.role_id WHERE r.code = 'WAITER' ORDER BY 1",
        )
        return { roles: roles.rows, perms: perms.rows.map((p) => p.permission_code) }
      })

    expect((await waiterRoles(t.tenantId)).roles).toHaveLength(0)

    await setTenantBusinessType(op, t.tenantId, 'FNB', noBills)
    const afterFnb = await waiterRoles(t.tenantId)
    expect(afterFnb.roles).toHaveLength(1)
    expect(afterFnb.roles[0]!.is_system).toBe(true)
    expect(afterFnb.perms).toEqual(['bill.edit', 'bill.handover', 'bill.void_item'])

    // Moving away from RETAIL again must not create a second WAITER role.
    await setTenantBusinessType(op, t.tenantId, 'RETAIL', noBills)
    await setTenantBusinessType(op, t.tenantId, 'BOTH', noBills)
    expect((await waiterRoles(t.tenantId)).roles).toHaveLength(1)
  })

  it('changes the type and writes exactly one platform audit entry; the same type again is a no-op', async () => {
    const t = await createTenant(op, {
      name: 'Audit Shop',
      slug: uniqueSlug('bt-audit'),
      ownerEmail: 'o5@example.test',
      ownerDisplayName: 'Owner',
    })

    const first = await setTenantBusinessType(op, t.tenantId, 'FNB', noBills)
    const again = await setTenantBusinessType(op, t.tenantId, 'FNB', noBills)
    expect(first.businessType).toBe('FNB')
    expect(again.businessType).toBe('FNB')

    await inTenant(t.tenantId, async (q) => {
      const row = await q('SELECT business_type FROM tenant WHERE id = $1', [t.tenantId])
      expect(row.rows[0]!.business_type).toBe('FNB')
      const audit = await q(
        "SELECT channel, before_data, after_data FROM audit_log WHERE action = 'tenant.business_type_changed'",
      )
      expect(audit.rows).toHaveLength(1)
      expect(audit.rows[0]!.channel).toBe('PLATFORM')
      expect(audit.rows[0]!.before_data).toEqual({ businessType: 'BOTH' })
      expect(audit.rows[0]!.after_data).toMatchObject({ businessType: 'FNB' })
    })
  })

  it('blocks a move to RETAIL while OPEN bills exist and leaves the type unchanged', async () => {
    const t = await createTenant(op, {
      name: 'Bills Shop',
      slug: uniqueSlug('bt-bills'),
      ownerEmail: 'o6@example.test',
      ownerDisplayName: 'Owner',
    })

    const error = await setTenantBusinessType(op, t.tenantId, 'RETAIL', {
      countOpenBills: async () => 3,
    }).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(BusinessTypeChangeBlockedError)
    expect((error as BusinessTypeChangeBlockedError).reasons).toEqual({
      openBills: 3,
      activeWaiterRegisters: 0,
    })
    await inTenant(t.tenantId, async (q) => {
      const row = await q('SELECT business_type FROM tenant WHERE id = $1', [t.tenantId])
      expect(row.rows[0]!.business_type).toBe('BOTH')
    })
  })

  it('blocks a move to RETAIL while a WAITER register is active and allows it once it is inactive', async () => {
    const f = await bootstrapIdentityTenant(uniqueSlug('bt-waiter'))
    const le = await createLegalEntity(f.actor, { name: 'PT Waiter', isPkp: false })
    const outlet = await createOutlet(f.actor, {
      legalEntityId: le.id,
      code: 'OUT01',
      name: 'Outlet 01',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'INCLUSIVE',
    })
    const waiter = await createRegister(f.actor, {
      outletId: outlet.id,
      code: 'WTR01',
      name: 'Waiter 1',
      registerType: 'WAITER',
      invoicePrefix: null,
    })

    const blocked = await setTenantBusinessType(op, f.tenantId, 'RETAIL', noBills).catch(
      (e: unknown) => e,
    )
    expect(blocked).toBeInstanceOf(BusinessTypeChangeBlockedError)
    expect((blocked as BusinessTypeChangeBlockedError).reasons).toEqual({
      openBills: 0,
      activeWaiterRegisters: 1,
    })

    await updateRegister(f.actor, { id: waiter.id, status: 'INACTIVE' })
    const moved = await setTenantBusinessType(op, f.tenantId, 'RETAIL', noBills)
    expect(moved.businessType).toBe('RETAIL')
  })

  it('does not run the blocking checks for any other move', async () => {
    const t = await createTenant(op, {
      name: 'Free Moves',
      slug: uniqueSlug('bt-free'),
      ownerEmail: 'o7@example.test',
      ownerDisplayName: 'Owner',
      businessType: 'RETAIL',
    })
    const explode = {
      countOpenBills: async (): Promise<number> => {
        throw new Error('must not be called')
      },
    }
    expect((await setTenantBusinessType(op, t.tenantId, 'FNB', explode)).businessType).toBe('FNB')
    expect((await setTenantBusinessType(op, t.tenantId, 'BOTH', explode)).businessType).toBe('BOTH')
  })

  it('exposes the current business type through the auth metadata without caching', async () => {
    const slug = uniqueSlug('bt-meta')
    const created = await createTenant(op, {
      name: 'Meta Shop',
      slug,
      ownerEmail: 'o8@example.test',
      ownerDisplayName: 'Owner',
    })
    expect((await getTenantAuthMetadataBySlug(slug))?.businessType).toBe('BOTH')

    await setTenantBusinessType(op, created.tenantId, 'FNB', noBills)
    expect((await getTenantAuthMetadataBySlug(slug))?.businessType).toBe('FNB')
  })
})
