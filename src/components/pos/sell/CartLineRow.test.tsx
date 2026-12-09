// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import { parseQty, toMoney } from '~/lib/kernel'
import type { CartLine } from '~/pos/domain/cart'
import { CartLineRow } from './CartLineRow'

const sampleLine: CartLine = {
  id: 'l1',
  lineNo: 1,
  skuId: 's1',
  productId: 'p1',
  uomId: 'u1',
  skuCode: 'KOP-1',
  itemName: 'Kopi Susu',
  uomCode: 'pcs',
  conversionFactor: parseQty('1'),
  allowFraction: true,
  qty: parseQty('1'),
  qtyBase: parseQty('1'),
  unitPrice: toMoney(15000),
  priceSource: 'TENANT_DEFAULT',
  isOpenPrice: false,
  taxable: true,
}

afterEach(async () => {
  cleanup()
  await changeLocale('en-US')
})

describe('CartLineRow', () => {
  it('parses comma decimals in id-ID, rejects dot decimals without clearing text, and accepts integers', async () => {
    await changeLocale('id-ID')
    const onSetQty = vi.fn(() => null)

    render(
      <div role="list">
        <CartLineRow
          line={sampleLine}
          lineNet={toMoney(15000)}
          lineDiscount={toMoney(0)}
          selected={false}
          uomOptions={[]}
          onSelect={vi.fn()}
          onIncrement={vi.fn()}
          onDecrement={vi.fn()}
          onSetQty={onSetQty}
          onChangeUom={vi.fn(() => null)}
          onOpenPriceEdit={vi.fn()}
          onOpenDiscount={vi.fn()}
          onRemove={vi.fn()}
        />
      </div>,
    )

    const input = screen.getByLabelText('Jumlah') as HTMLInputElement

    fireEvent.change(input, { target: { value: '1,5' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSetQty).toHaveBeenCalledWith('1.5')

    onSetQty.mockClear()
    fireEvent.change(input, { target: { value: '1.5' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSetQty).not.toHaveBeenCalled()
    expect(screen.getByText('Gunakan koma untuk desimal (mis. 1,5).')).toBeTruthy()
    expect(input.value).toBe('1.5')

    fireEvent.change(input, { target: { value: '2' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSetQty).toHaveBeenCalledWith('2')
  })
})
