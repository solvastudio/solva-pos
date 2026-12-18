import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearRecipes,
  createModifierGroup,
  getRecipeForMenuSku,
  linkModifierGroupProduct,
  saveRecipe,
  searchIngredientOptions,
  unlinkModifierGroupProduct,
  updateProduct,
} from '~/modules/catalog/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { ownerClient, withClient } from './helpers/db'
import { setupFnbTenant } from './helpers/fnb'

describe('Recipe / Single-level BOM service integration', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterEach(() => {
    resetCompositionForTests()
  })

  afterAll(async () => {
    await closePools()
  })

  it('saves scale-4 recipes, emits audit trail, warns on untracked stock, and computes estimated cost', async () => {
    const f = await setupFnbTenant('fnb-rcp')

    // Seed stock balance on tracked ingredient: 100 gr valued at Rp 2.000 => Rp 20/gr
    await withTenant(f.tenantId, (tx) =>
      tx.execute(
        sql`INSERT INTO stock_balance (outlet_id, sku_id, tenant_id, qty, inventory_value, cost_unknown)
            VALUES (${f.outletA}, ${f.ingTrackedSkuId}, ${f.tenantId}, 100, 2000, false)`,
      ),
    )

    const saved = await saveRecipe(f.catalogActor, {
      menuSkuId: f.menuSkuId,
      items: [
        { ingredientSkuId: f.ingTrackedSkuId, qty: '150.5000' },
        { ingredientSkuId: f.ingUntrackedSkuId, qty: '2' },
      ],
    })

    expect(saved.items).toHaveLength(2)
    expect(saved.warnings).toHaveLength(1)
    expect(saved.warnings[0]?.ingredientSkuId).toBe(f.ingUntrackedSkuId)

    const trackedItem = saved.items.find((i) => i.ingredientSkuId === f.ingTrackedSkuId)!
    expect(Number(trackedItem.qty)).toBe(150.5)
    expect(trackedItem.estimatedUnitCost).toBe(20)
    expect(trackedItem.estimatedLineCost).toBe(3010)

    // Atomic replace-all removes untracked item and updates qty
    const replaced = await saveRecipe(f.catalogActor, {
      menuSkuId: f.menuSkuId,
      items: [{ ingredientSkuId: f.ingTrackedSkuId, qty: '200' }],
    })
    expect(replaced.items).toHaveLength(1)
    expect(replaced.estimatedTotalCost).toBe(4000)

    // Verify audit_log logged recipe.changed
    const auditCount = await withTenant(f.tenantId, async (tx) => {
      const res = await tx.execute<{ cnt: string }>(
        sql`SELECT count(*)::text AS cnt FROM audit_log WHERE entity_type = 'recipe' AND action = 'recipe.changed'`,
      )
      return Number(res.rows[0]!.cnt)
    })
    expect(auditCount).toBe(2)

    const fetched = await getRecipeForMenuSku(f.catalogActor, f.menuSkuId)
    expect(fetched.items).toHaveLength(1)
    expect(fetched.items[0]?.ingredientVariantLabel).toBeNull()

    // The saved row carries the ingredient's variant label so two variants of one product stay distinguishable.
    await withTenant(f.tenantId, (tx) =>
      tx.execute(sql`UPDATE sku SET variant_label = 'L / Merah' WHERE id = ${f.ingTrackedSkuId}::uuid`),
    )
    const labelled = await getRecipeForMenuSku(f.catalogActor, f.menuSkuId)
    expect(labelled.items[0]?.ingredientVariantLabel).toBe('L / Merah')

    // Clearing several recipes is all or nothing.
    await expect(
      clearRecipes(f.catalogActor, { menuSkuIds: [f.menuSkuId, '01890000-0000-7000-8000-000000000000'] }),
    ).rejects.toThrow(/Menu SKU not found/)
    expect((await getRecipeForMenuSku(f.catalogActor, f.menuSkuId)).items).toHaveLength(1)

    // Multi-level recipe rejection: menuSkuId already has its own recipe so menu2 cannot use it
    await expect(
      saveRecipe(f.catalogActor, {
        menuSkuId: f.menu2SkuId,
        items: [{ ingredientSkuId: f.menuSkuId, qty: '1' }],
      }),
    ).rejects.toThrow('admin.recipe.multiLevel')

    // Non-MENU_FNB rejection
    await expect(
      saveRecipe(f.catalogActor, {
        menuSkuId: f.ingTrackedSkuId,
        items: [{ ingredientSkuId: f.ingUntrackedSkuId, qty: '1' }],
      }),
    ).rejects.toThrow(/MENU_FNB/)

    // Ingredient picker options exclude SKUs that have their own recipe and excluded menuSkuId
    const { items: options } = await searchIngredientOptions(f.catalogActor, { excludeMenuSkuId: f.menu2SkuId })
    expect(options.some((o) => o.skuId === f.menuSkuId)).toBe(false)
    expect(options.some((o) => o.skuId === f.menu2SkuId)).toBe(false)
    expect(options.some((o) => o.skuId === f.ingTrackedSkuId)).toBe(true)

    // Clearing several at once empties each one and records one audit entry per SKU.
    await clearRecipes(f.catalogActor, { menuSkuIds: [f.menuSkuId, f.menu2SkuId] })
    expect((await getRecipeForMenuSku(f.catalogActor, f.menuSkuId)).items).toEqual([])
    const cleared = await withTenant(f.tenantId, async (tx) => {
      const res = await tx.execute<{ entity_id: string; items: number }>(
        sql`SELECT entity_id::text AS entity_id, jsonb_array_length(before_data->'items') AS items
            FROM audit_log WHERE entity_type = 'recipe' ORDER BY chain_seq DESC LIMIT 2`,
      )
      return res.rows
    })
    expect(cleared).toHaveLength(2)
    expect(cleared).toEqual(
      expect.arrayContaining([
        { entity_id: f.menuSkuId, items: 1 },
        { entity_id: f.menu2SkuId, items: 0 },
      ]),
    )
  })

  it('handles dormant RETAIL recipes, ingredientHasDormantRecipe errors, and RETAIL tenant rules', async () => {
    const f = await setupFnbTenant('fnb-dormant')

    // Give menu2 a recipe while still MENU_FNB, then convert menu2 to RETAIL so its recipe sleeps.
    await saveRecipe(f.catalogActor, {
      menuSkuId: f.menu2SkuId,
      items: [{ ingredientSkuId: f.ingUntrackedSkuId, qty: '5' }],
    })
    const grp = await createModifierGroup(f.catalogActor, {
      name: 'Dormant Mod',
      selectionType: 'SINGLE',
      minSelect: 0,
      maxSelect: 1,
      isActive: true,
    })
    await linkModifierGroupProduct(f.catalogActor, {
      modifierGroupId: grp.id,
      productId: f.menu2ProductId,
      sortOrder: 0,
    })
    await updateProduct(f.catalogActor, {
      id: f.menu2ProductId,
      productType: 'RETAIL',
    })

    // 1. The ingredient picker surfaces the dormant RETAIL SKU with hasDormantRecipe: true.
    const { items: opts } = await searchIngredientOptions(f.catalogActor, { excludeMenuSkuId: f.menuSkuId })
    const dormantOpt = opts.find((o) => o.skuId === f.menu2SkuId)
    expect(dormantOpt).toBeTruthy()
    expect(dormantOpt?.hasDormantRecipe).toBe(true)

    // 2. Trying to use that RETAIL-with-dormant-recipe SKU as an ingredient yields a clear i18n key.
    await expect(
      saveRecipe(f.catalogActor, {
        menuSkuId: f.menuSkuId,
        items: [{ ingredientSkuId: f.menu2SkuId, qty: '1' }],
      }),
    ).rejects.toThrow('admin.recipe.ingredientHasDormantRecipe')

    // 3. Clearing the dormant recipe on a RETAIL product succeeds and soft-deletes recipe_item rows.
    const cleared = await saveRecipe(f.catalogActor, {
      menuSkuId: f.menu2SkuId,
      items: [],
    })
    expect(cleared.items).toHaveLength(0)

    const remainingActive = await withTenant(f.tenantId, async (tx) => {
      const res = await tx.execute<{ cnt: string }>(
        sql`SELECT count(*)::text AS cnt FROM recipe_item
            WHERE menu_sku_id = ${f.menu2SkuId} AND deleted_at IS NULL`,
      )
      return Number(res.rows[0]!.cnt)
    })
    expect(remainingActive).toBe(0)

    // 4. RETAIL tenant: saveRecipe with items -> FEATURE_DISABLED; unlink modifier -> succeeds.
    await withClient(ownerClient, async (c) => {
      await c.query('BEGIN')
      try {
        await c.query("SELECT set_config('app.tenant_id', $1, true)", [f.tenantId])
        const res = await c.query(`UPDATE tenant SET business_type = 'RETAIL' WHERE id = $1`, [
          f.tenantId,
        ])
        expect(res.rowCount).toBe(1)
        await c.query('COMMIT')
      } catch (err) {
        await c.query('ROLLBACK')
        throw err
      }
    })

    let featureErr: unknown
    try {
      await saveRecipe(f.catalogActor, {
        menuSkuId: f.menuSkuId,
        items: [{ ingredientSkuId: f.ingUntrackedSkuId, qty: '1' }],
      })
    } catch (err) {
      featureErr = err
    }
    expect(featureErr).toBeInstanceOf(AppError)
    expect((featureErr as AppError).code).toBe('FEATURE_DISABLED')

    let linkErr: unknown
    try {
      await linkModifierGroupProduct(f.catalogActor, {
        modifierGroupId: grp.id,
        productId: f.menuProductId,
        sortOrder: 0,
      })
    } catch (err) {
      linkErr = err
    }
    expect(linkErr).toBeInstanceOf(AppError)
    expect((linkErr as AppError).code).toBe('FEATURE_DISABLED')

    await expect(
      unlinkModifierGroupProduct(f.catalogActor, {
        modifierGroupId: grp.id,
        productId: f.menu2ProductId,
      }),
    ).resolves.toBeUndefined()
  })
})
