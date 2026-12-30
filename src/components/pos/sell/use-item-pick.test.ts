// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SolvaDb } from '~/pos/db/solva-db'
import type { SellCatalogItem } from './types'
import { useItemPick } from './use-item-pick'

vi.mock('~/pos/data/catalog.repo', () => ({
  findByBarcode: vi.fn(async () => null),
  createCatalogScanDeps: vi.fn(),
}))
vi.mock('./cart-item', () => ({
  buildCartItemForSku: () => ({ itemName: 'Kopi', taxable: false }),
  variantOptions: () => [],
}))

const item = (skuCount: number) =>
  ({ product: { id: 'p', name: 'Kopi' }, skus: Array(skuCount).fill({ id: 's' }), defaultSku: { id: 's' } }) as unknown as SellCatalogItem

function setup(overrides: Partial<Parameters<typeof useItemPick>[0]> = {}) {
  const spies = { onResolved: vi.fn(), openVariantPicker: vi.fn(), setFeedbackError: vi.fn() }
  const { result } = renderHook(() =>
    useItemPick({
      db: {} as SolvaDb,
      outletId: 'o',
      catalog: { uomOptionsBySku: new Map(), catalogItems: [], categoryTax: new Map(), priceMap: new Map() },
      searchQuery: 'kop',
      setSearchQuery: vi.fn(),
      filteredItems: [item(1)],
      taxProfile: () => 'PB1',
      ...spies,
      ...overrides,
    }),
  )
  return { pick: result.current, ...spies }
}

describe('useItemPick', () => {
  it('Enter on a search with one result picks it', async () => {
    const { pick, onResolved } = setup()
    await act(() => pick.handleSearchSubmit())
    expect(onResolved).toHaveBeenCalledOnce()
  })

  it('asks for the variant when there is more than one', () => {
    const { pick, onResolved, openVariantPicker } = setup()
    act(() => pick.handleSelectProduct(item(2)))
    expect(openVariantPicker).toHaveBeenCalledOnce()
    expect(onResolved).not.toHaveBeenCalled()
  })

  it('picks nothing while blocked, also through the variant picker', () => {
    const { pick, onResolved, openVariantPicker, setFeedbackError } = setup({ blockedMessage: 'no' })
    act(() => {
      pick.handleSelectProduct(item(2))
      pick.addItemForSku(item(1).product, item(1).defaultSku, {} as never)
    })
    expect(openVariantPicker).not.toHaveBeenCalled()
    expect(onResolved).not.toHaveBeenCalled()
    expect(setFeedbackError).toHaveBeenLastCalledWith('no')
  })
})
