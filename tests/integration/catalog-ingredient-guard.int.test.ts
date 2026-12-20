import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  __clearImportPlansForTests,
  clearModifierSkuOverride,
  clearRecipes,
  createModifier,
  createModifierGroup,
  createProduct,
  linkModifierGroupProduct,
  openCatalogExport,
  previewCatalogImport,
  commitCatalogImport,
  removeAttributeValue,
  saveRecipe,
  setModifierSkuOverride,
  unlinkModifierGroupProduct,
  updateModifier,
  updateProduct,
  updateSku,
} from '~/modules/catalog/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { collectCsv } from '../helpers/collect-stream'
import { setupFnbTenant, type FnbTestFixture } from './helpers/fnb'

const IN_USE = /admin\.catalog\.ingredientInUse/

async function productIdOfSku(f: FnbTestFixture, skuId: string): Promise<string> {
  return withTenant(f.tenantId, async (tx) => {
    const r = await tx.execute<{ product_id: string }>(
      sql`SELECT product_id FROM sku WHERE tenant_id = ${f.tenantId}::uuid AND id = ${skuId}::uuid`,
    )
    return r.rows[0]!.product_id
  })
}

const useInRecipe = (f: FnbTestFixture, skuId: string, menuSkuId = f.menuSkuId) =>
  saveRecipe(f.catalogActor, { menuSkuId, items: [{ ingredientSkuId: skuId, qty: '10' }] })

/** Deactivates one row of the exported catalog CSV through the import preview. */
async function deactivationCsv(f: FnbTestFixture, productCode: string): Promise<string> {
  const csv = await collectCsv(
    await openCatalogExport(f.catalogActor, { kind: 'catalog', filter: {}, template: false }),
  )
  const [header, ...rows] = csv.trimEnd().split('\n')
  const columns = header!.split(',')
  const activeAt = columns.indexOf('active')
  const codeAt = columns.indexOf('product_code')
  const cells = rows.find((row) => row.split(',')[codeAt] === productCode)!.split(',')
  cells[activeAt] = 'N'
  // The fixture's SKU codes differ from the product code; an empty cell matches the default SKU.
  cells[columns.indexOf('sku_code')] = ''
  return [header, cells.join(',')].join('\n')
}

describe('ingredients in use cannot be deactivated (BR-CAT-059)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
    __clearImportPlansForTests()
  })

  afterAll(async () => {
    await closePools()
  })

  it('rejects product and SKU deactivation while a recipe uses the SKU, and allows it afterwards', async () => {
    const f = await setupFnbTenant('guard-rcp')
    await useInRecipe(f, f.ingTrackedSkuId)

    await expect(
      updateProduct(f.catalogActor, { id: f.retailProductId, isActive: false }),
    ).rejects.toThrow(IN_USE)

    await clearRecipes(f.catalogActor, { menuSkuIds: [f.menuSkuId] })
    await updateProduct(f.catalogActor, { id: f.retailProductId, isActive: false })
    await updateProduct(f.catalogActor, { id: f.retailProductId, isActive: true })
  })

  it('counts active options and SKU overrides, and ignores inactive menus', async () => {
    const f = await setupFnbTenant('guard-opt')
    const saltProductId = await productIdOfSku(f, f.ingUntrackedSkuId)
    const grp = await createModifierGroup(f.catalogActor, {
      name: 'Tambahan',
      selectionType: 'MULTI',
      minSelect: 0,
      maxSelect: null,
    })
    const option = await createModifier(f.catalogActor, {
      modifierGroupId: grp.id,
      name: 'Extra Garam',
      priceDelta: 0,
      ingredients: [{ ingredientSkuId: f.ingUntrackedSkuId, adjustType: 'ADD', qty: '1' }],
    })
    await expect(
      updateProduct(f.catalogActor, { id: saltProductId, isActive: false }),
    ).rejects.toThrow(IN_USE)
    await updateModifier(f.catalogActor, { id: option.id, isActive: false })
    await updateProduct(f.catalogActor, { id: saltProductId, isActive: false })
    await updateProduct(f.catalogActor, { id: saltProductId, isActive: true })

    // Used only by a per-SKU override of an otherwise empty option.
    const plain = await createModifier(f.catalogActor, {
      modifierGroupId: grp.id,
      name: 'Asin',
      priceDelta: 0,
      ingredients: [],
    })
    await linkModifierGroupProduct(f.catalogActor, {
      modifierGroupId: grp.id,
      productId: f.menuProductId,
    })
    await setModifierSkuOverride(f.catalogActor, {
      menuSkuId: f.menuSkuId,
      modifierId: plain.id,
      ingredients: [{ ingredientSkuId: f.ingUntrackedSkuId, adjustType: 'ADD', qty: '2' }],
    })
    await expect(
      updateProduct(f.catalogActor, { id: saltProductId, isActive: false }),
    ).rejects.toThrow(IN_USE)
    // Unlinking the group hides the override, so it must stop blocking.
    const link = { modifierGroupId: grp.id, productId: f.menuProductId }
    await unlinkModifierGroupProduct(f.catalogActor, link)
    await updateProduct(f.catalogActor, { id: saltProductId, isActive: false })
    await updateProduct(f.catalogActor, { id: saltProductId, isActive: true })
    await linkModifierGroupProduct(f.catalogActor, link)
    await clearModifierSkuOverride(f.catalogActor, { menuSkuId: f.menuSkuId, modifierId: plain.id })
    await updateProduct(f.catalogActor, { id: saltProductId, isActive: false })
    await updateProduct(f.catalogActor, { id: saltProductId, isActive: true })

    await useInRecipe(f, f.ingTrackedSkuId, f.menu2SkuId)
    await updateProduct(f.catalogActor, { id: f.menu2ProductId, isActive: false })
    await updateProduct(f.catalogActor, { id: f.retailProductId, isActive: false })
  })

  it('rejects removing a variant value whose SKU is an ingredient', async () => {
    const f = await setupFnbTenant('guard-var')
    const sauce = await createProduct(f.catalogActor, {
      categoryId: f.categoryId,
      code: 'SAUS',
      name: 'Saus',
      baseUomId: f.grUomId,
      hasVariants: true,
      attributes: [{ name: 'Rasa', values: ['Manis', 'Pedas'] }],
    })
    const spicy = sauce.skus.find((s) => s.variantLabel === 'Pedas')!
    await useInRecipe(f, spicy.id)
    const attr = sauce.attributes[0]!
    const value = attr.values.find((v) => v.value === 'Pedas')!
    await expect(
      updateSku(f.catalogActor, { skuId: spicy.id, isActive: false }),
    ).rejects.toThrow(IN_USE)
    await expect(
      removeAttributeValue(f.catalogActor, { productId: sauce.product.id, attributeValueId: value.id }),
    ).rejects.toThrow(IN_USE)
  })

  it('reports a CSV row that deactivates an ingredient, and re-checks at commit', async () => {
    const f = await setupFnbTenant('guard-csv')
    const csv = await deactivationCsv(f, 'BERAS')

    // Clean preview first, then a recipe starts using the SKU before the commit.
    const clean = await previewCatalogImport(f.catalogActor, csv, 'catalog.csv', 'update')
    expect(clean.errors).toEqual([])
    await useInRecipe(f, f.ingTrackedSkuId)
    await expect(commitCatalogImport(f.catalogActor, clean.token!)).rejects.toThrow(IN_USE)

    const blocked = await previewCatalogImport(f.catalogActor, csv, 'catalog.csv', 'update')
    expect(blocked.valid).toBe(false)
    expect(blocked.errors.map((e) => e.messageKey)).toEqual(['import.error.ingredientInUse'])
  })
})
