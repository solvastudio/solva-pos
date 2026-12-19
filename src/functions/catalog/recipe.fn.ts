import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { clearRecipesSchema, saveRecipeSchema } from '~/lib/contracts'
import {
  clearRecipes,
  getRecipeForMenuSku,
  saveRecipe,
  searchIngredientOptions,
} from '~/modules/catalog/public'
import {
  ingredientPickerSearchInputSchema,
  type MenuRecipeResult,
  type SkuPickerPage,
} from '~/modules/catalog/shared'
import type { MutationActionResult } from '~/modules/identity/shared'
import { requirePermission } from '~/server/auth/auth-middleware'
import { publicErrorMiddleware, runValidatedAction } from '../middleware'

const getRecipeInputSchema = z.object({
  menuSkuId: z.string().uuid(),
})

export const getRecipeForMenuSkuFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => getRecipeInputSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<MenuRecipeResult> => {
    return getRecipeForMenuSku(context.auth, data.menuSkuId)
  })

export const searchIngredientOptionsFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => ingredientPickerSearchInputSchema.parse(raw ?? {}))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<SkuPickerPage> => {
    return searchIngredientOptions(context.auth, data)
  })

export const saveRecipeFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => saveRecipeSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<MenuRecipeResult>> => {
    return runValidatedAction(() => saveRecipe(context.auth, data))
  })

export const clearRecipesFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => clearRecipesSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<null>> => {
    return runValidatedAction(async () => {
      await clearRecipes(context.auth, data)
      return null
    })
  })
