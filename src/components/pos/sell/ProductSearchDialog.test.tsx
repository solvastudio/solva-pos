// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import { parseQty, toMoney } from '~/lib/kernel'
import { ProductSearchDialog, type ProductSearchDialogProps } from './ProductSearchDialog'
import type { SellCatalogItem } from './types'

beforeEach(async () => {
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

const item = {
  product: { id: 'p1', name: 'Kopi', track_stock: false },
  skus: [{ id: 's1' }],
  baseUom: { code: 'pcs' },
  price: { kind: 'PRICE', price: toMoney(10_000), source: 'DEFAULT' },
  stockQty: null,
} as unknown as SellCatalogItem

function renderDialog(overrides: Partial<ProductSearchDialogProps> = {}) {
  const props: ProductSearchDialogProps = {
    open: true,
    onOpenChange: vi.fn(),
    query: '',
    onQueryChange: vi.fn(),
    onSubmit: vi.fn(),
    results: [],
    onSelect: vi.fn(),
    errorMessage: null,
    chosen: new Map(),
    summary: '0 item',
    ...overrides,
  }
  render(<ProductSearchDialog {...props} />)
  return props
}

describe('ProductSearchDialog', () => {
  it('shows only the hint before typing', () => {
    renderDialog()
    expect(screen.getByText('Type a name or code, or scan')).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('selects a row and removes one from a single line', async () => {
    const user = userEvent.setup()
    const onRemoveOne = vi.fn()
    const props = renderDialog({
      query: 'kop',
      results: [item],
      chosen: new Map([['p1', { qty: parseQty('2'), lineId: 'l1' }]]),
      onRemoveOne,
    })

    expect(screen.getByText('×2')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /Kopi/ }))
    expect(props.onSelect).toHaveBeenCalledWith(item)
    await user.click(screen.getByRole('button', { name: /Decrease/i }))
    expect(onRemoveOne).toHaveBeenCalledWith('l1')
  })
})
