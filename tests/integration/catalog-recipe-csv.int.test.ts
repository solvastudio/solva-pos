import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  __clearImportPlansForTests,
  commitRecipeImport,
  getRecipeForMenuSku,
  openCatalogExport,
  previewRecipeImport,
  saveRecipe,
} from '~/modules/catalog/public'
import { setTenantBusinessType } from '~/modules/identity/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { collectCsv } from '../helpers/collect-stream'
import { setupFnbTenant, type FnbTestFixture } from './helpers/fnb'
import { setupInventoryTenant } from './helpers/inventory'

const HEADER = 'sku_code,ingredient_sku_code,qty'
const csv = (...rows: string[]) => [HEADER, ...rows].join('\n')

const exportRecipes = async (f: FnbTestFixture, template = false) =>
  (await collectCsv(await openCatalogExport(f.catalogActor, { kind: 'recipe', filter: {}, template })))
    .trimEnd()
    .split('\n')

const storedRecipe = async (f: FnbTestFixture) =>
  (await getRecipeForMenuSku(f.catalogActor, f.menuSkuId)).items
    .map((i) => [i.ingredientSkuId, Number(i.qty)])
    .sort()

describe('recipe CSV export and import (BR-CAT-060)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
    __clearImportPlansForTests()
  })

  afterAll(async () => {
    await closePools()
  })

  it('exports one canonical row per ingredient and only the header as a template', async () => {
    const f = await setupFnbTenant('rcsv-exp')
    await saveRecipe(f.catalogActor, {
      menuSkuId: f.menuSkuId,
      items: [
        { ingredientSkuId: f.ingUntrackedSkuId, qty: '2.5' },
        { ingredientSkuId: f.ingTrackedSkuId, qty: '150' },
      ],
    })
    const lines = await exportRecipes(f)
    expect(lines[0]).toBe('sku_code,ingredient_sku_code,qty,product_name,variant_label,ingredient_name,uom')
    expect(lines.slice(1)).toEqual([
      'NASGOR-01,BERAS-01,150,Nasi Goreng,,Beras Putih,gr',
      'NASGOR-01,GARAM-01,2.5,Nasi Goreng,,Garam Dapur,gr',
    ])
    expect(await exportRecipes(f, true)).toHaveLength(1)
  })

  it('adds and updates rows, keeps the others, and is all-or-nothing', async () => {
    const f = await setupFnbTenant('rcsv-imp')
    const add = await previewRecipeImport(
      f.catalogActor,
      csv('nasgor-01,beras-01,150'),
      'recipes.csv',
      'add',
    )
    expect(add.errors).toEqual([])
    await commitRecipeImport(f.catalogActor, add.token!)

    const second = await previewRecipeImport(f.catalogActor, csv('NASGOR-01,GARAM-01,3'), 'r.csv', 'add')
    await commitRecipeImport(f.catalogActor, second.token!)
    const update = await previewRecipeImport(f.catalogActor, csv('NASGOR-01,GARAM-01,4'), 'r.csv', 'update')
    await commitRecipeImport(f.catalogActor, update.token!)
    expect(await storedRecipe(f)).toEqual(
      [
        [f.ingTrackedSkuId, 150],
        [f.ingUntrackedSkuId, 4],
      ].sort(),
    )

    const bad = await previewRecipeImport(
      f.catalogActor,
      csv('NASGOR-01,BERAS-01,1', 'NASGOR-01,TIDAK-ADA,1'),
      'r.csv',
      'update',
    )
    expect(bad.valid).toBe(false)
    expect(bad.token).toBeUndefined()
    expect(bad.errorFile).toBeDefined()
  })

  it('imports several menus at once, each with its own recipe and audit entry', async () => {
    const f = await setupFnbTenant('rcsv-multi')
    const preview = await previewRecipeImport(
      f.catalogActor,
      csv('NASGOR-01,BERAS-01,150', 'AYAMBK-01,GARAM-01,2', 'AYAMBK-01,BERAS-01,10'),
      'r.csv',
      'add',
    )
    expect(preview.errors).toEqual([])
    await commitRecipeImport(f.catalogActor, preview.token!)

    expect(await storedRecipe(f)).toEqual([[f.ingTrackedSkuId, 150]])
    const second = await getRecipeForMenuSku(f.catalogActor, f.menu2SkuId)
    expect(second.items.map((i) => Number(i.qty)).sort((a, b) => a - b)).toEqual([2, 10])
    const audited = await withTenant(f.tenantId, (tx) =>
      tx.execute<{ entity_id: string }>(
        sql`SELECT entity_id FROM audit_log WHERE tenant_id = ${f.tenantId}::uuid AND action = 'recipe.changed'`,
      ),
    )
    expect(audited.rows.map((r) => r.entity_id).sort()).toEqual([f.menuSkuId, f.menu2SkuId].sort())
  })

  it('aborts when the recipe changed after the preview', async () => {
    const f = await setupFnbTenant('rcsv-conc')
    const preview = await previewRecipeImport(f.catalogActor, csv('NASGOR-01,BERAS-01,150'), 'r.csv', 'add')
    await saveRecipe(f.catalogActor, {
      menuSkuId: f.menuSkuId,
      items: [{ ingredientSkuId: f.ingUntrackedSkuId, qty: '1' }],
    })
    await expect(commitRecipeImport(f.catalogActor, preview.token!)).rejects.toThrow(/dataChanged/)
    expect(await storedRecipe(f)).toEqual([[f.ingUntrackedSkuId, 1]])
  })

  it('needs catalog.import and an F&B tenant', async () => {
    // No waiter register and no open bill, so the tenant can become retail.
    const f = await setupInventoryTenant('rcsv-perm')
    const actor = f.actor
    await expect(
      previewRecipeImport(
        { ...actor, permissions: new Set(['catalog.manage']) },
        csv('INV-A,INV-B,1'),
        'r.csv',
        'add',
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    await setTenantBusinessType(
      { platformUserId: crypto.randomUUID(), email: 'op-rcsv@example.test' },
      f.tenantId,
      'RETAIL',
      { countOpenBills: async () => 0 },
    )
    await expect(
      openCatalogExport(actor, { kind: 'recipe', filter: {}, template: false }).then(collectCsv),
    ).rejects.toMatchObject({ code: 'FEATURE_DISABLED' })
    await expect(
      previewRecipeImport(actor, csv('INV-A,INV-B,1'), 'r.csv', 'add'),
    ).rejects.toMatchObject({ code: 'FEATURE_DISABLED' })
  })
})
