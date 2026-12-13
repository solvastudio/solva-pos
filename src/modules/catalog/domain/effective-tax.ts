export type EffectiveTax = 'PPN' | 'PB1' | 'EXEMPT' | 'UNRESOLVED'

export interface TaxCategoryNode {
  readonly id: string
  readonly parentId: string | null
  readonly taxCode: 'PPN' | 'PB1' | 'EXEMPT' | null
}

const MAX_HOPS = 3

/** Tax of a category: its own code, else the nearest ancestor's; UNRESOLVED when none is set (BR-TAX-013). */
export function resolveCategoryTax(
  categoryId: string | null | undefined,
  byId: ReadonlyMap<string, TaxCategoryNode>,
): EffectiveTax {
  let cursor = categoryId ?? null
  for (let hop = 0; hop < MAX_HOPS && cursor !== null; hop += 1) {
    const node = byId.get(cursor)
    if (!node) return 'UNRESOLVED'
    if (node.taxCode !== null) return node.taxCode
    cursor = node.parentId
  }
  return 'UNRESOLVED'
}

export interface TaxProductInput {
  readonly taxable: boolean
  readonly taxCode?: 'PPN' | 'PB1' | null
  readonly categoryId: string
}

/** Effective tax of a product under a PPN_PB1 outlet (BR-TAX-013). */
export function resolveEffectiveTax(
  product: TaxProductInput,
  byId: ReadonlyMap<string, TaxCategoryNode>,
): EffectiveTax {
  if (!product.taxable) return 'EXEMPT'
  if (product.taxCode === 'PPN' || product.taxCode === 'PB1') return product.taxCode
  return resolveCategoryTax(product.categoryId, byId)
}

export function toCategoryTaxMap(
  categories: readonly TaxCategoryNode[],
): ReadonlyMap<string, TaxCategoryNode> {
  return new Map(categories.map((c) => [c.id, c]))
}
