// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import { roundToUnit, toMoney } from '~/lib/kernel'
import { calcSale } from '~/lib/sales-calc'
import {
  addItem,
  createEmptyCart,
  setLineDiscount,
  toCalcInput,
  type CartResult,
} from '~/pos/domain/cart'
import { CartPanel } from './CartPanel'

function unwrapCart(res: CartResult | { readonly ok: true; readonly cart: ReturnType<typeof createEmptyCart> } | { readonly ok: false; readonly error: string }) {
  if (!res.ok) throw new Error(`Expected ok cart result, got ${res.error}`)
  return res.cart
}

beforeEach(async () => {
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('CartPanel (SCR-P04)', () => {
  it('displays V-04 grand total (112,476) + cash rounding preview (112,500) and disables Pay when shift is closed', async () => {
    const user = userEvent.setup()
    let cart = createEmptyCart({
      finalizeId: 'f1',
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN',
        taxRate: '11',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: true,
      },
      cashRoundingUnit: 100,
      taxRateId: 't1',
      createdAt: '2026-11-20T01:00:00.000Z',
      shiftId: null,
    })

    cart = unwrapCart(
      addItem(
        cart,
        {
          skuId: 's1',
          productId: 'p1',
          uomId: 'u1',
          skuCode: 'KOP',
          itemName: 'Kopi',
          uomCode: 'pcs',
          conversionFactor: '1',
          taxable: true,
          productType: 'RETAIL',
          trackStock: true,
          allowFraction: false,
          price: { kind: 'PRICE', price: toMoney(18_500), source: 'OUTLET' },
        },
        { newId: 'l1', qtyInput: '2' },
      ),
    )

    cart = unwrapCart(
      addItem(
        cart,
        {
          skuId: 's2',
          productId: 'p2',
          uomId: 'u1',
          skuCode: 'GUL',
          itemName: 'Gula 1kg',
          uomCode: 'pcs',
          conversionFactor: '1',
          taxable: true,
          productType: 'RETAIL',
          trackStock: true,
          allowFraction: false,
          price: { kind: 'PRICE', price: toMoney(16_000), source: 'DEFAULT' },
        },
        { newId: 'l2' },
      ),
    )

    cart = unwrapCart(
      addItem(
        cart,
        {
          skuId: 's3',
          productId: 'p3',
          uomId: 'u1',
          skuCode: 'SUS',
          itemName: 'Susu UHT 1L',
          uomCode: 'pcs',
          conversionFactor: '1',
          taxable: true,
          productType: 'RETAIL',
          trackStock: true,
          allowFraction: false,
          price: { kind: 'PRICE', price: toMoney(17_900), source: 'OUTLET' },
        },
        { newId: 'l3', qtyInput: '3' },
      ),
    )

    cart = unwrapCart(setLineDiscount(cart, 'l3', { type: 'PERCENT', pct: '10' }))

    const calc = calcSale(toCalcInput(cart))
    const cashTotal = toMoney(roundToUnit(calc.grandTotal, cart.cashRoundingUnit))
    const totals = {
      calc,
      cashTotal,
      roundingDelta: cashTotal - calc.grandTotal,
      itemCount: cart.lines.length,
    }

    const onPay = vi.fn()
    const { container, rerender } = render(
      <CartPanel
        cart={cart}
        totals={totals}
        selectedLineId="l1"
        shiftOpen={false}
        uomOptionsBySku={new Map()}
        onSelectLine={vi.fn()}
        onIncrementLine={vi.fn()}
        onDecrementLine={vi.fn()}
        onSetQty={() => null}
        onChangeUom={() => null}
        onOpenPriceEdit={vi.fn()}
        onOpenLineDiscount={vi.fn()}
        onOpenBillDiscount={vi.fn()}
        onOpenCustomer={vi.fn()}
        onRemoveLine={vi.fn()}
        onPay={onPay}
      />,
    )

    expect(screen.getAllByText(/112[.,]476/).length).toBeGreaterThan(0)
    expect(screen.getByText(/112[.,]500/)).toBeTruthy()
    for (const pay of screen.getAllByRole('button', { name: /Open a shift to pay/i })) {
      expect((pay as HTMLButtonElement).disabled).toBe(true)
    }

    rerender(
      <CartPanel
        cart={{ ...cart, shiftId: 'shift-1' }}
        totals={totals}
        selectedLineId="l1"
        shiftOpen={true}
        uomOptionsBySku={new Map()}
        onSelectLine={vi.fn()}
        onIncrementLine={vi.fn()}
        onDecrementLine={vi.fn()}
        onSetQty={() => null}
        onChangeUom={() => null}
        onOpenPriceEdit={vi.fn()}
        onOpenLineDiscount={vi.fn()}
        onOpenBillDiscount={vi.fn()}
        onOpenCustomer={vi.fn()}
        onRemoveLine={vi.fn()}
        onPay={onPay}
      />,
    )

    await user.click(screen.getAllByRole('button', { name: /^Pay/i })[0]!)
    expect(onPay).toHaveBeenCalledOnce()

    const axeRes = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(axeRes.violations).toEqual([])

    // Phone: the bar opens the cart as a sheet; tablet portrait: a button pulls the panel up.
    await user.click(screen.getByRole('button', { name: /Expand cart/i }))
    expect(screen.getByRole('button', { name: /Shrink cart/i }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(screen.getByRole('button', { name: /View cart/i }))
    expect(screen.getByRole('dialog', { name: 'Cart' })).toBeTruthy()
  })

  it('scrolls the selected cart line row into view when selection changes', () => {
    const scrollIntoViewMock = vi.fn()
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollIntoViewMock

    try {
      let cart = createEmptyCart({
        finalizeId: 'f2',
        config: {
          priceTaxMode: 'EXCLUSIVE',
          taxProfile: 'NONE',
          taxRate: '0',
          serviceChargeEnabled: false,
          serviceChargeRate: '0',
          serviceChargeTaxable: true,
        },
        cashRoundingUnit: 0,
        taxRateId: null,
        createdAt: '2026-11-20T01:00:00.000Z',
        shiftId: 'shift-1',
      })
      cart = unwrapCart(
        addItem(
          cart,
          {
            skuId: 's1',
            productId: 'p1',
            uomId: 'u1',
            skuCode: 'KOP',
            itemName: 'Kopi',
            uomCode: 'pcs',
            conversionFactor: '1',
            taxable: false,
            productType: 'RETAIL',
            trackStock: true,
            allowFraction: false,
            price: { kind: 'PRICE', price: toMoney(10_000), source: 'OUTLET' },
          },
          { newId: 'l1' },
        ),
      )
      cart = unwrapCart(
        addItem(
          cart,
          {
            skuId: 's2',
            productId: 'p2',
            uomId: 'u1',
            skuCode: 'TEH',
            itemName: 'Teh',
            uomCode: 'pcs',
            conversionFactor: '1',
            taxable: false,
            productType: 'RETAIL',
            trackStock: true,
            allowFraction: false,
            price: { kind: 'PRICE', price: toMoney(8_000), source: 'OUTLET' },
          },
          { newId: 'l2' },
        ),
      )

      const calc = calcSale(toCalcInput(cart))
      const totals = {
        calc,
        cashTotal: toMoney(calc.grandTotal),
        roundingDelta: 0,
        itemCount: cart.lines.length,
      }

      const commonProps = {
        cart,
        totals,
        shiftOpen: true,
        uomOptionsBySku: new Map(),
        onSelectLine: vi.fn(),
        onIncrementLine: vi.fn(),
        onDecrementLine: vi.fn(),
        onSetQty: () => null,
        onChangeUom: () => null,
        onOpenPriceEdit: vi.fn(),
        onOpenLineDiscount: vi.fn(),
        onOpenBillDiscount: vi.fn(),
        onOpenCustomer: vi.fn(),
        onRemoveLine: vi.fn(),
        onPay: vi.fn(),
      }

      const { rerender } = render(<CartPanel {...commonProps} selectedLineId="l1" />)
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1)
      expect(scrollIntoViewMock).toHaveBeenLastCalledWith({ block: 'nearest' })

      scrollIntoViewMock.mockClear()
      rerender(<CartPanel {...commonProps} selectedLineId="l2" />)
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1)
      expect(scrollIntoViewMock).toHaveBeenLastCalledWith({ block: 'nearest' })
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView
    }
  })

  it('hides Tax (PPN) line in cart summary when priceTaxMode is INCLUSIVE', () => {
    let cart = createEmptyCart({
      finalizeId: 'f3',
      config: {
        priceTaxMode: 'INCLUSIVE',
        taxProfile: 'PPN',
        taxRate: '11',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: true,
      },
      cashRoundingUnit: 0,
      taxRateId: 't1',
      createdAt: '2026-11-20T01:00:00.000Z',
      shiftId: 'shift-1',
    })
    cart = unwrapCart(
      addItem(
        cart,
        {
          skuId: 's1',
          productId: 'p1',
          uomId: 'u1',
          skuCode: 'KOP',
          itemName: 'Kopi',
          uomCode: 'pcs',
          conversionFactor: '1',
          taxable: true,
          productType: 'RETAIL',
          trackStock: true,
          allowFraction: false,
          price: { kind: 'PRICE', price: toMoney(66_500), source: 'OUTLET' },
        },
        { newId: 'l1' },
      ),
    )

    const calc = calcSale(toCalcInput(cart))
    render(
      <CartPanel
        cart={cart}
        totals={{
          calc,
          cashTotal: toMoney(calc.grandTotal),
          roundingDelta: 0,
          itemCount: cart.lines.length,
        }}
        selectedLineId="l1"
        shiftOpen={true}
        uomOptionsBySku={new Map()}
        onSelectLine={vi.fn()}
        onIncrementLine={vi.fn()}
        onDecrementLine={vi.fn()}
        onSetQty={() => null}
        onChangeUom={() => null}
        onOpenPriceEdit={vi.fn()}
        onOpenLineDiscount={vi.fn()}
        onOpenBillDiscount={vi.fn()}
        onOpenCustomer={vi.fn()}
        onRemoveLine={vi.fn()}
        onPay={vi.fn()}
      />,
    )

    expect(screen.queryByText(/Tax \(PPN\)/i)).toBeNull()
  })

  it('offers to open a shift instead of paying', async () => {
    const user = userEvent.setup()
    const onOpenShift = vi.fn()
    const onPay = vi.fn()
    let cart = createEmptyCart({
      finalizeId: 'f3',
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'NONE',
        taxRate: '0',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: true,
      },
      cashRoundingUnit: 0,
      taxRateId: null,
      createdAt: '2026-11-20T01:00:00.000Z',
      shiftId: null,
    })
    cart = unwrapCart(
      addItem(
        cart,
        {
          skuId: 's1',
          productId: 'p1',
          uomId: 'u1',
          skuCode: 'KOP',
          itemName: 'Kopi',
          uomCode: 'pcs',
          conversionFactor: '1',
          taxable: false,
          productType: 'RETAIL',
          trackStock: false,
          allowFraction: false,
          price: { kind: 'PRICE', price: toMoney(10_000), source: 'DEFAULT' },
        },
        { newId: 'l1' },
      ),
    )
    const calc = calcSale(toCalcInput(cart))

    render(
      <CartPanel
        cart={cart}
        totals={{ calc, cashTotal: toMoney(calc.grandTotal), roundingDelta: 0, itemCount: 0 }}
        selectedLineId={null}
        shiftOpen={false}
        onOpenShift={onOpenShift}
        uomOptionsBySku={new Map()}
        onSelectLine={vi.fn()}
        onIncrementLine={vi.fn()}
        onDecrementLine={vi.fn()}
        onSetQty={() => null}
        onChangeUom={() => null}
        onOpenPriceEdit={vi.fn()}
        onOpenLineDiscount={vi.fn()}
        onOpenBillDiscount={vi.fn()}
        onOpenCustomer={vi.fn()}
        onRemoveLine={vi.fn()}
        onPay={onPay}
      />,
    )

    await user.click(screen.getAllByRole('button', { name: /Open Shift/i })[0]!)
    expect(onOpenShift).toHaveBeenCalled()
    expect(onPay).not.toHaveBeenCalled()
  })
})
