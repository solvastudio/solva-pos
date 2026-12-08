import { afterAll, describe, expect, it } from 'vitest'
import { deleteSupplier, listSuppliers, saveSupplier } from '~/modules/inventory/public'
import { closePools } from '~/server/db'
import { setupInventoryTenant } from './helpers/inventory'

describe('suppliers (CRUD, soft-delete)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('add, update, and reject duplicate names (case-insensitive)', async () => {
    const t = await setupInventoryTenant('sup')
    const a = await saveSupplier(t.actor, { name: '  PT Susu Murni ', contact: '021-555' })
    await expect(saveSupplier(t.actor, { name: 'pt susu murni' })).rejects.toThrow(/supplierNameTaken/)
    await saveSupplier(t.actor, { id: a.id, name: 'PT Susu Murni Jaya', contact: null })
    const list = await listSuppliers(t.actor)
    expect(list).toEqual([
      { id: expect.any(String), name: 'Umum', contact: null, active: true, isSystem: true },
      { id: a.id, name: 'PT Susu Murni Jaya', contact: null, active: true, isSystem: false },
    ])
  })

  it('name length (max 120) and contact (max 200) validation', async () => {
    const t = await setupInventoryTenant('sup-len')
    await expect(saveSupplier(t.actor, { name: '   ' })).rejects.toThrow(/supplierNameRequired/)
    await expect(saveSupplier(t.actor, { name: 'x'.repeat(121) })).rejects.toThrow(/supplierNameRequired/)
    await expect(saveSupplier(t.actor, { name: 'Ok', contact: 'y'.repeat(201) })).rejects.toThrow(/supplierContactMax/)
  })

  it('delete = soft-delete: removed from the active list, still present when requested; the name may be reused', async () => {
    const t = await setupInventoryTenant('sup-del')
    const a = await saveSupplier(t.actor, { name: 'Gudang Lama' })
    await deleteSupplier(t.actor, a.id)
    expect((await listSuppliers(t.actor)).filter((s) => !s.isSystem)).toEqual([])
    const withInactive = (await listSuppliers(t.actor, { includeInactive: true })).filter((s) => !s.isSystem)
    expect(withInactive.map((s) => [s.id, s.active])).toEqual([[a.id, false]])
    await saveSupplier(t.actor, { name: 'Gudang Lama' })
    expect((await listSuppliers(t.actor)).filter((s) => !s.isSystem).length).toBe(1)
  })

  it('creates the system supplier "Umum" once, allows rename, forbids delete (BR-STK-021)', async () => {
    const t = await setupInventoryTenant('sup-sys')
    const first = await listSuppliers(t.actor)
    const sys = first.filter((s) => s.isSystem)
    expect(sys).toHaveLength(1)
    expect(sys[0]!.name).toBe('Umum')
    // Second call does not create another one.
    expect((await listSuppliers(t.actor)).filter((s) => s.isSystem)).toHaveLength(1)
    await saveSupplier(t.actor, { id: sys[0]!.id, name: 'Pasar Umum' })
    expect((await listSuppliers(t.actor)).find((s) => s.isSystem)?.name).toBe('Pasar Umum')
    await expect(deleteSupplier(t.actor, sys[0]!.id)).rejects.toThrow(/supplierSystemLocked/)
  })

  it('adopts an existing active supplier named "umum" as the system supplier', async () => {
    const t = await setupInventoryTenant('sup-adopt')
    // Create before the first list call so ensureSystemSupplier has not run yet.
    const a = await saveSupplier(t.actor, { name: 'UMUM' })
    const list = await listSuppliers(t.actor)
    expect(list.filter((s) => s.isSystem).map((s) => s.id)).toEqual([a.id])
  })
})
