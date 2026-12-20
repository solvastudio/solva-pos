import { z } from 'zod'
import { MODIFIER_ADJUST_TYPE, MODIFIER_SELECTION_TYPE } from './enums'
import { zMoney, zQtyPositive, zSafeNonNegInt, zUuid } from './primitives'

export const FNB_TABLE_CODE_REGEX = /^[A-Za-z0-9\-_.]{1,10}$/

export const createFnbTableSchema = z.object({
  outletId: zUuid,
  code: z
    .string()
    .trim()
    .regex(FNB_TABLE_CODE_REGEX, 'Table code must match ^[A-Za-z0-9\\-_.]{1,10}$'),
  area: z.string().trim().max(40).nullable().optional(),
  capacity: z.number().int().min(1).max(1000).nullable().optional(),
  sortOrder: z.number().int().default(0),
})

export const updateFnbTableSchema = z.object({
  id: zUuid,
  code: z
    .string()
    .trim()
    .regex(FNB_TABLE_CODE_REGEX, 'Table code must match ^[A-Za-z0-9\\-_.]{1,10}$')
    .optional(),
  area: z.string().trim().max(40).nullable().optional(),
  capacity: z.number().int().min(1).max(1000).nullable().optional(),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
})

export const createModifierGroupSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    selectionType: z.enum(MODIFIER_SELECTION_TYPE).default('MULTI'),
    minSelect: zSafeNonNegInt.default(0),
    maxSelect: zSafeNonNegInt.nullable().optional(),
    isActive: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (v.maxSelect !== null && v.maxSelect !== undefined && v.maxSelect < v.minSelect) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxSelect'],
        message: 'maxSelect must be >= minSelect',
      })
    }
    if (v.selectionType === 'SINGLE' && v.minSelect > 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['minSelect'],
        message: 'SINGLE selection cannot require more than 1 item',
      })
    }
  })

export const updateModifierGroupSchema = z
  .object({
    id: zUuid,
    name: z.string().trim().min(1).max(60).optional(),
    selectionType: z.enum(MODIFIER_SELECTION_TYPE).optional(),
    minSelect: zSafeNonNegInt.optional(),
    maxSelect: zSafeNonNegInt.nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if (
      v.maxSelect !== null &&
      v.maxSelect !== undefined &&
      v.minSelect !== undefined &&
      v.maxSelect < v.minSelect
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxSelect'],
        message: 'maxSelect must be >= minSelect',
      })
    }
  })

export const modifierIngredientInputSchema = z
  .object({
    ingredientSkuId: zUuid,
    adjustType: z.enum(MODIFIER_ADJUST_TYPE),
    qty: zQtyPositive.nullable(),
    /** Replacement ingredient; required for REPLACE and forbidden otherwise (BR-RCP-009). */
    replacementSkuId: zUuid.nullable().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.adjustType === 'REMOVE' && v.qty !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['qty'],
        message: 'REMOVE adjustment must have null qty',
      })
    }
    if (v.adjustType !== 'REMOVE' && v.qty === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['qty'],
        message: 'ADD, REDUCE and REPLACE adjustments require positive qty',
      })
    }
    if (v.adjustType === 'REPLACE') {
      if (!v.replacementSkuId) {
        ctx.addIssue({
          code: 'custom',
          path: ['replacementSkuId'],
          message: 'REPLACE adjustment requires a replacement ingredient',
        })
      } else if (v.replacementSkuId === v.ingredientSkuId) {
        ctx.addIssue({
          code: 'custom',
          path: ['replacementSkuId'],
          message: 'Replacement ingredient must differ from the replaced one',
        })
      }
    } else if (v.replacementSkuId) {
      ctx.addIssue({
        code: 'custom',
        path: ['replacementSkuId'],
        message: 'Only REPLACE adjustments take a replacement ingredient',
      })
    }
  })

export const createModifierSchema = z.object({
  modifierGroupId: zUuid,
  name: z.string().trim().min(1).max(60),
  priceDelta: zMoney.default(0),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
  isDefault: z.boolean().default(false),
  maxQty: z.number().int().min(1).max(99).default(1),
  ingredients: z.array(modifierIngredientInputSchema).optional(),
})

export const updateModifierSchema = z.object({
  id: zUuid,
  name: z.string().trim().min(1).max(60).optional(),
  priceDelta: zMoney.optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  isDefault: z.boolean().optional(),
  maxQty: z.number().int().min(1).max(99).optional(),
  ingredients: z.array(modifierIngredientInputSchema).optional(),
})

export const setModifierSkuOverrideSchema = z.object({
  menuSkuId: zUuid,
  modifierId: zUuid,
  /** Full replacement list; may be empty (the option then consumes nothing for this SKU). */
  ingredients: z.array(modifierIngredientInputSchema).max(50),
})

export const clearModifierSkuOverrideSchema = z.object({
  menuSkuId: zUuid,
  modifierId: zUuid,
})

export type SetModifierSkuOverrideInput = z.infer<typeof setModifierSkuOverrideSchema>
export type ClearModifierSkuOverrideInput = z.infer<typeof clearModifierSkuOverrideSchema>

export const linkModifierGroupProductSchema = z.object({
  modifierGroupId: zUuid,
  productId: zUuid,
  sortOrder: z.number().int().default(0),
})

export const unlinkModifierGroupProductSchema = z.object({
  modifierGroupId: zUuid,
  productId: zUuid,
})

export const setModifierOutletBlocksSchema = z.object({
  modifierId: zUuid,
  /**
   * Per-outlet changes only; outlets not listed keep their current state. Sending just the changed
   * outlets lets a Manager edit their own outlets without touching outlets outside their scope.
   */
  changes: z
    .array(z.object({ outletId: zUuid, available: z.boolean() }))
    .min(1)
    .max(200),
})
export type SetModifierOutletBlocksInput = z.infer<typeof setModifierOutletBlocksSchema>

export const BULK_LINK_PRODUCT_LIMIT = 200

export const bulkLinkModifierGroupSchema = z
  .object({
    modifierGroupId: zUuid,
    productIds: z.array(zUuid).max(BULK_LINK_PRODUCT_LIMIT).optional(),
    categoryId: zUuid.optional(),
  })
  .refine((v) => (v.productIds !== undefined && v.productIds.length > 0) !== (v.categoryId !== undefined), {
    message: 'Provide either productIds or categoryId',
  })

export const recipeItemInputSchema = z.object({
  ingredientSkuId: zUuid,
  qty: zQtyPositive,
})

export const clearRecipesSchema = z.object({ menuSkuIds: z.array(zUuid).min(1).max(500) }).strict()

export const saveRecipeSchema = z
  .object({
    menuSkuId: zUuid,
    items: z.array(recipeItemInputSchema),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>()
    for (let i = 0; i < v.items.length; i += 1) {
      const item = v.items[i]!
      if (item.ingredientSkuId === v.menuSkuId) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', i, 'ingredientSkuId'],
          message: 'Menu SKU cannot be its own ingredient',
        })
      }
      if (seen.has(item.ingredientSkuId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', i, 'ingredientSkuId'],
          message: 'Duplicate ingredient SKU in recipe',
        })
      }
      seen.add(item.ingredientSkuId)
    }
  })

export type CreateFnbTableInput = z.input<typeof createFnbTableSchema>
export type UpdateFnbTableInput = z.input<typeof updateFnbTableSchema>
export type CreateModifierGroupInput = z.input<typeof createModifierGroupSchema>
export type UpdateModifierGroupInput = z.input<typeof updateModifierGroupSchema>
export type ModifierIngredientInput = z.input<typeof modifierIngredientInputSchema>
export type CreateModifierInput = z.input<typeof createModifierSchema>
export type UpdateModifierInput = z.input<typeof updateModifierSchema>
export type LinkModifierGroupProductInput = z.input<typeof linkModifierGroupProductSchema>
export type BulkLinkModifierGroupInput = z.input<typeof bulkLinkModifierGroupSchema>
export type SaveRecipeInput = z.input<typeof saveRecipeSchema>
