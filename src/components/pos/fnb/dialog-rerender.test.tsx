// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CustomerDialog } from '~/components/pos/sell/CustomerDialog'
import { DiscountDialog } from '~/components/pos/sell/DiscountDialog'
import { changeLocale } from '~/i18n'
import { createEmptyCart } from '~/pos/domain/cart'
import { HandoverDialog } from './HandoverDialog'
import { ModifierSheet } from './ModifierSheet'

/**
 * The screen behind a dialog re-renders whenever a sync lands, handing the dialog new objects with
 * the same content. What the cashier already entered must stay.
 */

beforeEach(async () => {
  await changeLocale('id-ID')
})
afterEach(cleanup)

const noop = () => {}

function register(id: string, name: string) {
  return {
    id,
    outlet_id: 'o1',
    code: id,
    name,
    register_type: 'CASHIER' as const,
    invoice_prefix: id,
    deleted_at: null,
  }
}

describe('dialogs keep their input across re-renders', () => {
  it('ModifierSheet keeps the ticked modifier', async () => {
    const sheet = () => (
      <ModifierSheet
        open
        mode="ADD"
        itemName="Nasi Goreng"
        baseUnitPrice={35000}
        groups={[
          {
            group: { id: 'g1', name: 'Tambahan', selection_type: 'MULTI', min_select: 0, max_select: 3, is_active: true },
            options: [
              { id: 'm1', modifier_group_id: 'g1', name: 'Extra Sambal', price_delta: 2000, is_active: true, sort_order: 1 },
            ],
          },
        ]}
        initialSelected={[]}
        onOpenChange={noop}
        onSubmit={noop}
      />
    )
    const { rerender } = render(sheet())
    await userEvent.click(screen.getByText('Extra Sambal'))
    rerender(sheet())
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true)
  })

  it('CustomerDialog keeps the typed name', async () => {
    const dialog = () => (
      <CustomerDialog open initialCustomer={{ name: 'Budi' }} onOpenChange={noop} onSave={noop} />
    )
    const { rerender } = render(dialog())
    const name = screen.getByLabelText('Nama pelanggan') as HTMLInputElement
    await userEvent.clear(name)
    await userEvent.type(name, 'Siti')
    rerender(dialog())
    expect(name.value).toBe('Siti')
  })

  it('DiscountDialog keeps the typed discount', async () => {
    const cart = createEmptyCart({
      finalizeId: 'f1',
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'NONE',
        taxRate: '0',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: false,
      },
      cashRoundingUnit: 100,
      taxRateId: null,
      createdAt: '2026-12-10T00:00:00.000Z',
      shiftId: null,
    })
    const dialog = () => (
      <DiscountDialog
        open
        target={{ kind: 'BILL' }}
        cart={cart}
        roleLimitPct="100"
        db={null}
        outletId="o1"
        deviceId="d1"
        registerId="r1"
        requesterId="s1"
        trustedNowMs={0}
        maxSeenMs={0}
        onOpenChange={noop}
        onApply={noop}
      />
    )
    const { rerender } = render(dialog())
    const value = screen.getByLabelText('Nilai diskon') as HTMLInputElement
    await userEvent.type(value, '10')
    rerender(dialog())
    expect(value.value).toBe('10')
  })

  it('HandoverDialog selects the first register once loaded and keeps another choice', async () => {
    const dialog = (names: string[]) => (
      <HandoverDialog
        open
        billRef="M05-0001"
        cashierRegisters={names.map((n) => register(n, n))}
        onOpenChange={noop}
        onConfirm={noop}
      />
    )
    const { rerender } = render(dialog([]))
    rerender(dialog(['Kasir 1', 'Kasir 2']))
    const radios = () => screen.getAllByRole('radio') as HTMLInputElement[]
    expect(radios()[0]!.checked).toBe(true)
    await userEvent.click(radios()[1]!)
    rerender(dialog(['Kasir 1', 'Kasir 2']))
    expect(radios()[1]!.checked).toBe(true)
  })
})
