import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  bulkLinkModifierGroup,
  createModifier,
  createModifierGroup,
  getRecipeForMenuSku,
  listProductModifierGroups,
  saveRecipe,
  setModifierOutletBlocks,
  unlinkModifierGroupProduct,
  updateModifier,
} from '~/modules/catalog/public'
import { createPairingCode, createRegister, enrollDevice } from '~/modules/identity/public'
import { type FeedCursor, type FeedRow, pullPage, startPullCycle } from '~/modules/sync/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { newTestId, setupFnbTenant, type FnbTestFixture } from './helpers/fnb'

type PullScope = { tenantId: string; outletId: string; registerId: string; deviceId: string }

async function drainPull(scope: PullScope, cursor: FeedCursor | null = null) {
  const cycle = await startPullCycle(scope.tenantId)
  const rows: FeedRow[] = []
  let cur = cursor
  for (;;) {
    const page = await pullPage({
      tenantId: scope.tenantId,
      scope,
      cursor: cur,
      cycleUpper: cycle.upper,
      pageSize: 100,
    })
    if (page.fullResyncRequired) throw new Error('Unexpected full resync required')
    rows.push(...page.rows)
    cur = page.nextCursor
    if (!page.hasMore) break
  }
  return { rows, cursor: cur }
}

async function outletBScope(f: FnbTestFixture): Promise<PullScope> {
  const reg = await createRegister(f.actor, {
    outletId: f.outletB,
    code: 'CASB',
    name: 'Cashier B',
    registerType: 'CASHIER',
    invoicePrefix: 'CASB',
  })
  const pair = await createPairingCode(f.actor, reg.id)
  const enrolled = await enrollDevice(
    { slug: f.slug, code: pair.code, device_name: 'Cashier B Dev' },
    '10.10.0.3',
    { minDelayMs: 0 },
  )
  return { tenantId: f.tenantId, outletId: f.outletB, registerId: reg.id, deviceId: enrolled.device_id }
}

const group = (f: FnbTestFixture, selectionType: 'SINGLE' | 'MULTI', name = 'Grup') =>
  createModifierGroup(f.catalogActor, {
    name,
    selectionType,
    minSelect: 0,
    maxSelect: selectionType === 'SINGLE' ? 1 : null,
  })

describe('modifier features', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('links a group to many products and reports how many share it (BR-FNB-017)', async () => {
    const f = await setupFnbTenant('mod-bulk')
    const grp = await group(f, 'MULTI')
    const products = [f.menuProductId, f.menu2ProductId, f.retailProductId]
    await expect(
      bulkLinkModifierGroup(f.catalogActor, { modifierGroupId: grp.id, productIds: products }),
    ).resolves.toMatchObject({ linked: 2, skipped: 1 })
    await expect(
      bulkLinkModifierGroup(f.catalogActor, { modifierGroupId: grp.id, productIds: products }),
    ).resolves.toMatchObject({ linked: 0, skipped: 3 })
    const linked = await listProductModifierGroups(f.catalogActor, f.menuProductId)
    expect(linked[0]?.linkedProductCount).toBe(2)

    await unlinkModifierGroupProduct(f.catalogActor, {
      modifierGroupId: grp.id,
      productId: f.menu2ProductId,
    })
    await expect(
      bulkLinkModifierGroup(f.catalogActor, { modifierGroupId: grp.id, categoryId: f.categoryId }),
    ).resolves.toMatchObject({ linked: 1 })
  })

  it('keeps one default per single group and validates maxQty and REPLACE (BR-FNB-020/021, BR-RCP-009)', async () => {
    const f = await setupFnbTenant('mod-dflt')
    const single = await group(f, 'SINGLE', 'Ukuran')
    const multi = await group(f, 'MULTI', 'Topping')
    const option = (modifierGroupId: string, extra: Record<string, unknown>) =>
      createModifier(f.catalogActor, {
        modifierGroupId,
        name: `Opsi ${newTestId().slice(-6)}`,
        priceDelta: 0,
        ingredients: [],
        ...extra,
      })

    const a = await option(single.id, { isDefault: true })
    await option(single.id, { isDefault: true })
    const flags = await withTenant(f.tenantId, async (tx) => {
      const r = await tx.execute<{ id: string; is_default: boolean }>(
        sql`SELECT id, is_default FROM modifier WHERE tenant_id = ${f.tenantId}::uuid`,
      )
      return r.rows
    })
    expect(flags.filter((x) => x.is_default)).toHaveLength(1)
    expect(flags.find((x) => x.id === a.id)?.is_default).toBe(false)

    await expect(option(multi.id, { isDefault: true })).rejects.toThrow(/defaultSingleOnly/)
    await expect(option(single.id, { isDefault: true, isActive: false })).rejects.toThrow(
      /defaultNeedsActive/,
    )
    await expect(option(single.id, { maxQty: 2 })).rejects.toThrow(/maxQtySingleOnly/)
    await expect(option(multi.id, { maxQty: 100 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    await expect(option(multi.id, { maxQty: 3 })).resolves.toMatchObject({ maxQty: 3 })

    const b = await option(single.id, { isDefault: true })
    await expect(updateModifier(f.catalogActor, { id: b.id, isActive: false })).resolves.toMatchObject({
      isDefault: false,
    })

    const replace = (extra: Record<string, unknown>) =>
      option(multi.id, {
        ingredients: [
          { ingredientSkuId: f.ingTrackedSkuId, adjustType: 'REPLACE', qty: '5', ...extra },
        ],
      })
    await expect(replace({ replacementSkuId: f.ingUntrackedSkuId })).resolves.toBeDefined()
    await expect(replace({})).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    await expect(replace({ replacementSkuId: f.ingTrackedSkuId })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    })
    await expect(replace({ replacementSkuId: newTestId() })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    })
  })

  it('warns about missing recipes and oversized REDUCE, and hides cost without the permission', async () => {
    const f = await setupFnbTenant('mod-warn')
    const grp = await group(f, 'MULTI')
    const reduce = await createModifier(f.catalogActor, {
      modifierGroupId: grp.id,
      name: 'Kurangi',
      priceDelta: 0,
      ingredients: [{ ingredientSkuId: f.ingTrackedSkuId, adjustType: 'REDUCE', qty: '8' }],
    })
    await bulkLinkModifierGroup(f.catalogActor, {
      modifierGroupId: grp.id,
      productIds: [f.menuProductId],
    })
    const view = async () =>
      (await listProductModifierGroups(f.catalogActor, f.menuProductId))[0]!

    expect((await view()).productSkusWithoutRecipe).toBe(1)
    await saveRecipe(f.catalogActor, {
      menuSkuId: f.menuSkuId,
      items: [{ ingredientSkuId: f.ingTrackedSkuId, qty: '5' }],
    })
    expect((await view()).productSkusWithoutRecipe).toBe(0)
    expect((await view()).modifiers[0]?.reduceExceedsRecipeSkuCount).toBe(1)
    await updateModifier(f.catalogActor, {
      id: reduce.id,
      ingredients: [{ ingredientSkuId: f.ingTrackedSkuId, adjustType: 'REDUCE', qty: '3' }],
    })
    expect((await view()).modifiers[0]?.reduceExceedsRecipeSkuCount ?? 0).toBe(0)

    const noCost = { ...f.catalogActor, permissions: new Set(['catalog.manage']) }
    const recipe = await getRecipeForMenuSku(noCost, f.menuSkuId)
    expect(recipe.costVisible).toBe(false)
    expect(recipe.estimatedTotalCost).toBeNull()
    expect(recipe.items.every((i) => i.estimatedUnitCost === null && i.estimatedLineCost === null)).toBe(true)
    const hidden = (await listProductModifierGroups(noCost, f.menuProductId))[0]!
    expect(hidden.costVisible).toBe(false)
    expect(hidden.modifiers[0]?.costDelta).toBeUndefined()
  })

  it('syncs per-outlet option blocks only to the blocked outlet (BR-FNB-019)', async () => {
    const f = await setupFnbTenant('mod-block')
    const grp = await group(f, 'MULTI')
    const opt = await createModifier(f.catalogActor, {
      modifierGroupId: grp.id,
      name: 'Keju',
      priceDelta: 2000,
      ingredients: [],
    })
    await bulkLinkModifierGroup(f.catalogActor, {
      modifierGroupId: grp.id,
      productIds: [f.menuProductId],
    })
    const scopeB = await outletBScope(f)
    const scopeA = { ...f.cashierDev }
    const before = await drainPull(scopeB)
    const set = (available: boolean, outletId = f.outletB, actor = f.catalogActor) =>
      setModifierOutletBlocks(actor, { modifierId: opt.id, changes: [{ outletId, available }] })
    const activeBlocks = () =>
      withTenant(f.tenantId, async (tx) => {
        const r = await tx.execute<{ n: number }>(sql`
          SELECT count(*)::int AS n FROM modifier_outlet_block
          WHERE tenant_id = ${f.tenantId}::uuid AND deleted_at IS NULL`)
        return r.rows[0]!.n
      })

    await expect(set(false)).resolves.toMatchObject({ unavailableOutletIds: [f.outletB] })
    await set(false)
    expect(await activeBlocks()).toBe(1)
    const listed = await listProductModifierGroups(f.catalogActor, f.menuProductId)
    expect(listed[0]?.modifiers[0]?.unavailableOutletIds).toEqual([f.outletB])

    const blocked = await drainPull(scopeB, before.cursor)
    expect(blocked.rows.filter((r) => r.entity === 'modifier_outlet_block')).toHaveLength(1)
    const other = await drainPull(scopeA)
    expect(other.rows.filter((r) => r.entity === 'modifier_outlet_block')).toHaveLength(0)

    await expect(set(true)).resolves.toMatchObject({ unavailableOutletIds: [] })
    const unblocked = await drainPull(scopeB, blocked.cursor)
    expect(
      unblocked.rows.filter((r) => r.entity === 'modifier_outlet_block').map((r) => r.op),
    ).toEqual(['delete'])

    // One audit entry for the block and one for the unblock; the repeated block wrote none.
    const audited = await withTenant(f.tenantId, async (tx) => {
      const r = await tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM audit_log
        WHERE tenant_id = ${f.tenantId}::uuid AND entity_type = 'modifier_outlet_block'`)
      return r.rows[0]!.n
    })
    expect(audited).toBe(2)

    const scoped = { ...f.catalogActor, outletIds: [f.outletA] }
    await set(false)
    await expect(set(true, f.outletB, scoped)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await set(false, f.outletA, scoped)
    expect(await activeBlocks()).toBe(2)
    await expect(set(false, newTestId())).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  })
})
