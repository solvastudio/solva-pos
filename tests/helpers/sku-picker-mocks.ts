import type { SkuPickerOption, SkuPickerPage } from '~/modules/catalog/shared'

/** The SKU fixture shape the stock form tests already use. */
export interface TestSku {
  skuId: string
  skuCode: string
  productName: string
  productType: 'RETAIL' | 'MENU_FNB'
  baseUomId: string
  baseUomCode: string
  taxable: boolean
  uoms: Array<{ uomId: string; uomCode: string; factor: string; isBase: boolean }>
  variantLabel?: string | null
}

export function toPickerOption(s: TestSku): SkuPickerOption {
  return {
    ...s,
    variantLabel: s.variantLabel ?? null,
    productId: `product-${s.skuId}`,
    trackStock: true,
    hasDormantRecipe: false,
    uoms: s.uoms.map((u) => ({ ...u })),
  }
}

/** Fake server functions backed by a fixed SKU list; use inside `vi.mock('~/functions/inventory/stock-read.fn', …)`. */
export function makeStockSkuFns(list: readonly TestSku[]) {
  const options = list.map(toPickerOption)
  return {
    searchStockSkusFn: async ({
      data,
    }: {
      data: { kind: 'STOCK' | 'MENU'; search?: string; offset?: number }
    }): Promise<SkuPickerPage> => {
      const words = (data.search ?? '').toLowerCase().split(/\s+/).filter(Boolean)
      const items = options
        .filter((o) => (data.kind === 'MENU' ? o.productType === 'MENU_FNB' : o.productType !== 'MENU_FNB'))
        .filter((o) => {
          const hay = `${o.productName} ${o.skuCode} ${o.variantLabel ?? ''}`.toLowerCase()
          return words.every((w) => hay.includes(w))
        })
      return { items, hasMore: false, exactSkuId: null }
    },
    getSkuOptionsByIdsFn: async ({ data }: { data: { skuIds: string[] } }): Promise<SkuPickerOption[]> =>
      options.filter((o) => data.skuIds.includes(o.skuId)),
  }
}
