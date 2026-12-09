import type { TabRule } from '~/lib/admin-nav/tabs'

export const PRODUCT_TAB_IDS = [
  'info',
  'variants',
  'uoms',
  'prices',
  'availability',
  'modifiers',
  'recipe',
  'history',
] as const

export type ProductTabId = (typeof PRODUCT_TAB_IDS)[number]

/** i18n keys of the tab names, used for the page title (`staticData.tabTitleKeys`). */
export const PRODUCT_TAB_TITLE_KEYS: Readonly<Record<ProductTabId, string>> = {
  info: 'admin.catalog.tabInfo',
  variants: 'admin.catalog.tabVariants',
  uoms: 'admin.catalog.tabUoms',
  prices: 'admin.catalog.tabPrices',
  availability: 'admin.catalog.tabAvailability',
  modifiers: 'admin.catalog.tabModifiers',
  recipe: 'admin.catalog.tabRecipe',
  history: 'admin.audit.history.tabLabel',
}

export interface ProductTabInput {
  /** Holds `catalog.manage`. */
  canEditMaster: boolean
  /** Holds `audit.view`. */
  historyEnabled: boolean
  /**
   * The loaded product. Without it (route guard, before data is known) every tab counts as applicable;
   * only permissions are decided.
   */
  detail?: {
    product: { productType: string }
    modifierGroupLinkCount: number
    recipeItemCount: number
  } | null
}

/** Tab rules in display order. The single source of truth for which tabs a member sees. */
export function buildProductTabRules(input: ProductTabInput): readonly TabRule<ProductTabId>[] {
  const { canEditMaster, historyEnabled, detail } = input
  const isMenu = detail ? detail.product.productType === 'MENU_FNB' : true
  const hasModifiers = detail ? isMenu || detail.modifierGroupLinkCount > 0 : true
  const hasRecipe = detail ? isMenu || detail.recipeItemCount > 0 : true
  return [
    { id: 'info' },
    { id: 'variants' },
    { id: 'uoms' },
    { id: 'prices', allowed: canEditMaster },
    { id: 'availability', allowed: canEditMaster },
    { id: 'modifiers', allowed: canEditMaster, applicable: hasModifiers },
    { id: 'recipe', allowed: canEditMaster, applicable: hasRecipe },
    { id: 'history', allowed: historyEnabled },
  ]
}

/** Ids of the tabs that are shown: allowed and applicable. */
export function visibleProductTabs(rules: readonly TabRule<ProductTabId>[]): ReadonlySet<ProductTabId> {
  return new Set(
    rules.filter((r) => r.allowed !== false && r.applicable !== false).map((r) => r.id),
  )
}
