import { afterAll, describe, expect, it } from 'vitest'
import { createTable, deactivateOrDeleteTable, listTables, updateTable } from '~/modules/fnb/public'
import {
  createLegalEntity,
  createOutlet,
  createRegister,
  updateRegister,
} from '~/modules/identity/public'
import { closePools } from '~/server/db'
import { ownerClient, withClient } from './helpers/db'
import { bootstrapIdentityTenant } from './helpers/identity-actor'
import { uniqueSlug } from './helpers/tenants'

async function setType(tenantId: string, type: 'FNB' | 'RETAIL' | 'BOTH'): Promise<void> {
  // Direct SQL on purpose: these tests exercise the enforcement, not the platform change rules.
  await withClient(ownerClient, async (client) => {
    await client.query('BEGIN')
    try {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
      await client.query('UPDATE tenant SET business_type = $1 WHERE id = $2', [type, tenantId])
      await client.query('COMMIT')
    } catch (err) {
      await client.query('ROLLBACK')
      throw err
    }
  })
}

async function setup(prefix: string) {
  const f = await bootstrapIdentityTenant(uniqueSlug(prefix))
  const le = await createLegalEntity(f.actor, { name: 'PT Enforce', isPkp: false })
  const outlet = await createOutlet(f.actor, {
    legalEntityId: le.id,
    code: 'OUT01',
    name: 'Outlet 01',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'INCLUSIVE',
  })
  return { f, outlet }
}

describe('business type enforcement for admin F&B operations', () => {
  afterAll(async () => {
    await closePools()
  })

  it('lets a BOTH tenant manage tables and waiter registers', async () => {
    const { f, outlet } = await setup('bt-enf-both')

    const table = await createTable(f.actor, { outletId: outlet.id, code: 'T01', capacity: 2 })
    expect(table.code).toBe('T01')
    expect(await listTables(f.actor)).toHaveLength(1)

    const waiter = await createRegister(f.actor, {
      outletId: outlet.id,
      code: 'WTR01',
      name: 'Waiter 1',
      registerType: 'WAITER',
      invoicePrefix: null,
    })
    expect(waiter.registerType).toBe('WAITER')
  })

  it('rejects every table operation with FEATURE_DISABLED for a RETAIL tenant', async () => {
    const { f, outlet } = await setup('bt-enf-tables')
    const table = await createTable(f.actor, { outletId: outlet.id, code: 'T01', capacity: 2 })
    await setType(f.tenantId, 'RETAIL')

    const disabled = { code: 'FEATURE_DISABLED' }
    await expect(listTables(f.actor)).rejects.toMatchObject(disabled)
    await expect(
      createTable(f.actor, { outletId: outlet.id, code: 'T02' }),
    ).rejects.toMatchObject(disabled)
    await expect(updateTable(f.actor, { id: table.id, capacity: 6 })).rejects.toMatchObject(disabled)
    await expect(deactivateOrDeleteTable(f.actor, table.id)).rejects.toMatchObject(disabled)
  })

  it('keeps the tables and works again after the tenant moves back to BOTH', async () => {
    const { f, outlet } = await setup('bt-enf-back')
    await createTable(f.actor, { outletId: outlet.id, code: 'T01', capacity: 2 })
    await setType(f.tenantId, 'RETAIL')
    await expect(listTables(f.actor)).rejects.toMatchObject({ code: 'FEATURE_DISABLED' })

    await setType(f.tenantId, 'BOTH')
    const tables = await listTables(f.actor)
    expect(tables.map((t) => t.code)).toEqual(['T01'])
  })

  it('refuses a WAITER register in a RETAIL tenant but still allows a CASHIER register', async () => {
    const { f, outlet } = await setup('bt-enf-reg')
    await setType(f.tenantId, 'RETAIL')

    await expect(
      createRegister(f.actor, {
        outletId: outlet.id,
        code: 'WTR01',
        name: 'Waiter 1',
        registerType: 'WAITER',
        invoicePrefix: null,
      }),
    ).rejects.toMatchObject({ code: 'FEATURE_DISABLED' })

    const cashier = await createRegister(f.actor, {
      outletId: outlet.id,
      code: 'POS01',
      name: 'Cashier 1',
      registerType: 'CASHIER',
      invoicePrefix: 'OUT01-A',
    })
    expect(cashier.registerType).toBe('CASHIER')
  })

  it('refuses to reactivate an inactive WAITER register in a RETAIL tenant', async () => {
    const { f, outlet } = await setup('bt-enf-react')
    const waiter = await createRegister(f.actor, {
      outletId: outlet.id,
      code: 'WTR01',
      name: 'Waiter 1',
      registerType: 'WAITER',
      invoicePrefix: null,
    })
    await updateRegister(f.actor, { id: waiter.id, status: 'INACTIVE' })
    await setType(f.tenantId, 'RETAIL')

    await expect(
      updateRegister(f.actor, { id: waiter.id, status: 'ACTIVE' }),
    ).rejects.toMatchObject({ code: 'FEATURE_DISABLED' })

    await setType(f.tenantId, 'BOTH')
    const reactivated = await updateRegister(f.actor, { id: waiter.id, status: 'ACTIVE' })
    expect(reactivated.status).toBe('ACTIVE')
  })
})
