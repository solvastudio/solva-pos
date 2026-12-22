import type { ListLabelRowsInput, ProductType } from '~/modules/catalog/shared'

export interface MembersQueryFilter {
  search?: string
  roleId?: string
  outletId?: string
}

export interface ProductListQueryFilter {
  search?: string
  categoryId?: string
  type?: ProductType
  sellable?: 'YES' | 'NO'
  sort?: 'name' | 'category' | 'skus'
  dir?: 'asc' | 'desc'
  page?: number
  pageSize?: number
}

export interface PriceMatrixQueryFilter {
  search?: string
  categoryId?: string
  onlyMissing?: boolean
  page?: number
  pageSize?: number
}

export interface AvailabilityMatrixQueryFilter {
  search?: string
  categoryId?: string
  onlyExceptions?: boolean
  page?: number
  pageSize?: number
}

export const qk = {
  legalEntities: (tenantSlug: string) => ['identity', tenantSlug, 'legal-entities'] as const,
  outlets: (tenantSlug: string) => ['identity', tenantSlug, 'outlets'] as const,
  registers: (tenantSlug: string) => ['identity', tenantSlug, 'registers'] as const,
  members: (tenantSlug: string, filter?: MembersQueryFilter) =>
    ['identity', tenantSlug, 'members', filter ?? {}] as const,
  pendingInvites: (tenantSlug: string) => ['identity', tenantSlug, 'pending-invites'] as const,
  roles: (tenantSlug: string) => ['identity', tenantSlug, 'roles'] as const,
  roleMembers: (tenantSlug: string, roleId: string) =>
    ['identity', tenantSlug, 'role-members', roleId] as const,
  devices: (tenantSlug: string) => ['identity', tenantSlug, 'devices'] as const,
  products: (tenantSlug: string, filter?: ProductListQueryFilter) =>
    ['catalog', tenantSlug, 'products', filter ?? {}] as const,
  productCodeSuggestion: (tenantSlug: string, name: string) =>
    ['catalog', tenantSlug, 'product-code-suggestion', name] as const,
  productNameMatches: (tenantSlug: string, name: string, excludeProductId: string | null) =>
    ['catalog', tenantSlug, 'product-name-matches', name, excludeProductId] as const,
  productDetail: (tenantSlug: string, productId: string) =>
    ['catalog', tenantSlug, 'product', productId] as const,
  categories: (tenantSlug: string) => ['catalog', tenantSlug, 'categories'] as const,
  dualTaxState: (tenantSlug: string) => ['catalog', tenantSlug, 'dual-tax-state'] as const,
  uoms: (tenantSlug: string) => ['catalog', tenantSlug, 'uoms'] as const,
  outletOptions: (tenantSlug: string) => ['admin', tenantSlug, 'outlet-options'] as const,
  priceMatrix: (tenantSlug: string, filter?: PriceMatrixQueryFilter) =>
    ['catalog', tenantSlug, 'price-matrix', filter ?? {}] as const,
  availabilityMatrix: (tenantSlug: string, filter?: AvailabilityMatrixQueryFilter) =>
    ['catalog', tenantSlug, 'availability-matrix', filter ?? {}] as const,
  featureFlags: (tenantSlug: string) => ['catalog', tenantSlug, 'feature-flags'] as const,
  modifierGroups: (tenantSlug: string) => ['catalog', tenantSlug, 'modifier-groups'] as const,
  productModifierGroups: (tenantSlug: string, productId: string) =>
    ['catalog', tenantSlug, 'product-modifier-groups', productId] as const,
  recipeForSku: (tenantSlug: string, menuSkuId: string) =>
    ['catalog', tenantSlug, 'recipe', menuSkuId] as const,
  skuModifierOptions: (tenantSlug: string, menuSkuId: string) =>
    ['catalog', tenantSlug, 'sku-modifier-options', menuSkuId] as const,
  /** Prefix of every page cached by the ingredient picker dialog; the dialog appends the search text. */
  ingredientSearch: (tenantSlug: string, excludeMenuSkuId?: string) =>
    ['catalog', tenantSlug, 'ingredient-search', excludeMenuSkuId ?? ''] as const,
  fnbTables: (tenantSlug: string, outletId?: string) =>
    ['fnb', tenantSlug, 'tables', outletId ?? 'ALL'] as const,
  unknownBarcodes: (tenantSlug: string, filter: { status: string; outletId?: string }) =>
    ['catalog', tenantSlug, 'unknown-barcodes', filter] as const,
  labelRows: (tenantSlug: string, filter: ListLabelRowsInput) =>
    ['catalog', tenantSlug, 'label-rows', filter] as const,
}
