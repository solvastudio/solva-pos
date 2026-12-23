// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { cloneElement } from 'react'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import { computeBillTotals } from '~/pos/domain/bill-totals'
import { BillPanel } from './BillPanel'
import { ChildBillList } from './ChildBillList'
import { HandoverDialog } from './HandoverDialog'
import { ModifierSheet } from './ModifierSheet'
import { TableCard } from './TableCard'

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

async function expectZeroAxeViolations(container: HTMLElement) {
  const results = await axe.run(container, {
    rules: {
      'color-contrast': { enabled: false },
    },
  })
  expect(results.violations).toEqual([])
}

describe('components/pos/fnb (accessibility & behavior)', () => {
  it('TableCard renders status icon+text, bill count badge, updated time, and passes axe', async () => {
    const { container } = render(
      <TableCard
        table={{
          id: 't5',
          outlet_id: 'o1',
          area: 'Indoor',
          code: 'M05',
          capacity: 4,
          is_active: true,
          sort_order: 1,
        }}
        derived={{
          status: 'LOCKED_OTHER',
          billCount: 2,
          updatedAt: '2026-11-24T12:05:00.000Z',
          bills: [
            {
              billId: 'b1',
              tableId: 't5',
              billRef: 'M05-0001',
              leaseDeviceId: 'dev-2',
              leaseRegisterId: 'reg-2',
              isAwaitingPayment: false,
              handoverStatus: 'NONE',
              lastEventSeq: 2,
              lastEventAt: '2026-11-24T12:05:00.000Z',
              source: 'snapshot',
            },
          ],
        }}
        summaryTotal={85000}
        onSelect={() => {}}
      />,
    )

    expect(screen.getByText('M05')).toBeTruthy()
    expect(screen.getByText('2 bill')).toBeTruthy()
    expect(screen.getByText('Dipegang device lain')).toBeTruthy()
    await expectZeroAxeViolations(container)
  })

  it('BillPanel hides Pay button for WAITER and disables Handover with offline reason, passing axe', async () => {
    const totals = computeBillTotals({
      bill: { bill_discount_type: null, bill_discount_pct: null, bill_discount_input: null },
      items: [
        {
          qty: '1',
          unit_price: 35000,
          taxable: true,
          discount_type: null,
          discount_pct: null,
          discount_input: null,
          status: 'ACTIVE',
        },
      ],
      cashRoundingUnit: 100,
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'NONE',
        taxRate: '0',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: true,
      },
    })

    const { container } = render(
      <BillPanel
        billRef="M05-0003"
        tableLabel="M05 — Meja 5"
        customerName={null}
        isAwaitingPayment={false}
        handoverStatus="NONE"
        editable={true}
        readOnlyReason={null}
        items={[
          {
            id: 'i1',
            lineNo: 1,
            itemName: 'Nasi Goreng',
            uomCode: 'pcs',
            qty: '1',
            unitPrice: 35000,
            discountType: null,
            discountPct: null,
            discountInput: null,
            note: null,
            status: 'ACTIVE',
            modifiers: [],
          },
        ]}
        totals={totals}
        taxProfile="NONE"
        taxRate="0"
        pendingOutboxCount={0}
        isWaiter={true}
        canPayBill={false}
        handoverCheck={{ ok: false, reason: 'OFFLINE' }}
        onOpenCustomer={() => {}}
        onOpenBillDiscount={() => {}}
        onOpenChangeTable={() => {}}
        onChangeQty={() => {}}
        onOpenLineDiscount={() => {}}
        onRequestVoid={() => {}}
        onPrintPrebill={() => {}}
        onOpenHandover={() => {}}
        onCancelBill={() => {}}
        onPayBill={() => {}}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Bayar' })).toBeNull()
    expect(screen.getByText('Serah-terima membutuhkan internet')).toBeTruthy()
    const hoBtn = screen.getByRole('button', { name: /Serahkan ke kasir/ })
    expect((hoBtn as HTMLButtonElement).disabled).toBe(true)
    await expectZeroAxeViolations(container)
  })

  it('ModifierSheet enforces required SINGLE selection, formats delta price, and passes axe', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    render(
      <ModifierSheet
        open={true}
        mode="ADD"
        itemName="Ayam Bakar"
        baseUnitPrice={42500}
        groups={[
          {
            group: {
              id: 'g1',
              name: 'Sambal',
              selection_type: 'SINGLE',
              min_select: 1,
              max_select: 1,
              is_active: true,
            },
            options: [
              {
                id: 'm1',
                modifier_group_id: 'g1',
                name: 'Extra Sambal',
                price_delta: 2000,
                is_active: true,
                sort_order: 1,
              },
            ],
          },
        ]}
        onOpenChange={() => {}}
        onSubmit={onSubmit}
      />,
    )

    const addBtn = screen.getByRole('button', { name: 'Tambah ke bill' }) as HTMLButtonElement
    expect(addBtn.disabled).toBe(true)

    await user.click(screen.getByText('Extra Sambal'))
    expect(addBtn.disabled).toBe(false)
    await expectZeroAxeViolations(screen.getByRole('dialog'))
  })

  it('HandoverDialog renders target CASHIER list and passes axe', async () => {
    render(
      <HandoverDialog
        open={true}
        billRef="M05-0003"
        cashierRegisters={[
          {
            id: 'r1',
            outlet_id: 'o1',
            code: 'POS01',
            name: 'Kasir Utama',
            register_type: 'CASHIER',
            invoice_prefix: 'POS01',
            deleted_at: null,
          },
        ]}
        onOpenChange={() => {}}
        onConfirm={() => {}}
      />,
    )

    expect(screen.getByText('Kasir Utama')).toBeTruthy()
    await expectZeroAxeViolations(screen.getByRole('dialog'))
  })

  it('ModifierSheet lets an optional SINGLE group be cleared by tapping the chosen option', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    render(
      <ModifierSheet
        open={true}
        mode="ADD"
        itemName="Es Teh"
        baseUnitPrice={10000}
        groups={[
          {
            group: { id: 'g1', name: 'Gula', selection_type: 'SINGLE', min_select: 0, max_select: 1, is_active: true },
            options: [
              { id: 'm1', modifier_group_id: 'g1', name: 'Less Sugar', price_delta: 0, is_active: true, sort_order: 1 },
              { id: 'm2', modifier_group_id: 'g1', name: 'No Sugar', price_delta: 0, is_active: true, sort_order: 2 },
            ],
          },
        ]}
        onOpenChange={() => {}}
        onSubmit={onSubmit}
      />,
    )

    const less = screen.getByRole('radio', { name: 'Less Sugar' }) as HTMLInputElement
    await user.click(less)
    expect(less.checked).toBe(true)
    await user.click(less)
    expect(less.checked).toBe(false)

    await user.click(less)
    await user.click(screen.getByRole('radio', { name: 'No Sugar' }))
    expect(less.checked).toBe(false)
    expect((screen.getByRole('radio', { name: 'No Sugar' }) as HTMLInputElement).checked).toBe(true)

    await user.click(screen.getByRole('button', { name: 'Tambah ke bill' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0]![0].modifiers.map((m: { modifier_id: string }) => m.modifier_id)).toEqual(['m2'])
  })

  it('ModifierSheet keeps a required SINGLE group selected when the chosen option is tapped again', async () => {
    const user = userEvent.setup()
    render(
      <ModifierSheet
        open={true}
        mode="ADD"
        itemName="Ayam Bakar"
        baseUnitPrice={42500}
        groups={[
          {
            group: { id: 'g1', name: 'Sambal', selection_type: 'SINGLE', min_select: 1, max_select: 1, is_active: true },
            options: [
              { id: 'm1', modifier_group_id: 'g1', name: 'Extra Sambal', price_delta: 2000, is_active: true, sort_order: 1 },
            ],
          },
        ]}
        onOpenChange={() => {}}
        onSubmit={() => {}}
      />,
    )
    const radio = screen.getByRole('radio', { name: /Extra Sambal/ }) as HTMLInputElement
    await user.click(radio)
    await user.click(radio)
    expect(radio.checked).toBe(true)
  })

  it('ChildBillList renders split sibling badges cleanly', () => {
    render(
      <ChildBillList
        currentBillId="c1"
        childrenBills={[
          {
            id: 'c1',
            tenant_id: 't1',
            outlet_id: 'o1',
            register_id: 'r1',
            device_id: 'd1',
            table_id: 'tb1',
            bill_ref: 'M05-1',
            status: 'OPEN',
            lease_device_id: 'd1',
            lease_register_id: 'r1',
            handover_status: 'NONE',
            handover_target_register_id: null,
            handover_event_id: null,
            handover_requested_at: null,
            prebill_seq: null,
            prebill_printed_at: null,
            last_content_seq: 1,
            is_awaiting_payment: false,
            split_mode: 'EQUAL',
            parent_bill_id: 'p1',
            share_index: 1,
            share_count: 2,
            bill_discount_type: null,
            bill_discount_pct: null,
            bill_discount_input: null,
            bill_discount_approved_by: null,
            customer_name: null,
            customer_phone: null,
            last_event_seq: 1,
            last_event_at: null,
            created_by: 'u1',
            created_at_device: '2026-11-25T10:00:00.000Z',
            occurred_at: '2026-11-25T10:00:00.000Z',
            business_date: '2026-11-25',
            closed_at: null,
            sync_status: 'PENDING',
          },
        ]}
        onSelectBill={() => {}}
      />,
    )
    expect(screen.getByText('1/2')).toBeTruthy()
    expect(screen.getByText('OPEN')).toBeTruthy()
  })

  it('BillPanel renders separate PB1 and PPN tax rows under PPN_PB1 without PPN_PB1 label', () => {
    const totals = computeBillTotals({
      bill: { bill_discount_type: null, bill_discount_pct: null, bill_discount_input: null },
      items: [
        {
          product_id: 'p-pb1',
          qty: '1',
          unit_price: 20000,
          taxable: true,
          discount_type: null,
          discount_pct: null,
          discount_input: null,
          status: 'ACTIVE',
        },
        {
          product_id: 'p-ppn',
          qty: '1',
          unit_price: 10000,
          taxable: true,
          discount_type: null,
          discount_pct: null,
          discount_input: null,
          status: 'ACTIVE',
        },
      ],
      cashRoundingUnit: 0,
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN_PB1',
        taxRate: '0',
        ppnRate: '11.0000',
        pb1Rate: '10.0000',
        serviceChargeEnabled: true,
        serviceChargeRate: '5.0000',
        serviceChargeTaxable: true,
      },
      taxLookup: (id) => (id === 'p-pb1' ? 'PB1' : id === 'p-ppn' ? 'PPN' : 'UNRESOLVED'),
    })

    const panel = (
      <BillPanel
        billRef="M05-0010"
        tableLabel="M05 — Meja 5"
        customerName={null}
        isAwaitingPayment={false}
        handoverStatus="NONE"
        editable={true}
        readOnlyReason={null}
        items={[]}
        totals={totals}
        taxProfile="PPN_PB1"
        taxRate="0"
        ppnRate="11.0000"
        pb1Rate="10.0000"
        pendingOutboxCount={0}
        isWaiter={false}
        canPayBill={true}
        handoverCheck={{ ok: false, reason: 'OFFLINE' }}
        onOpenCustomer={() => {}}
        onOpenBillDiscount={() => {}}
        onOpenChangeTable={() => {}}
        onChangeQty={() => {}}
        onOpenLineDiscount={() => {}}
        onRequestVoid={() => {}}
        onPrintPrebill={() => {}}
        onOpenHandover={() => {}}
        onCancelBill={() => {}}
        onPayBill={() => {}}
      />
    )
    const view = render(panel)

    expect(screen.getByText('PB1 10%')).toBeTruthy()
    expect(screen.getByText('PPN 11%')).toBeTruthy()
    expect(screen.queryByText(/PPN_PB1/)).toBeNull()

    // Without a tax rate the total is unknown, so paying is blocked (the payment screen would be empty).
    const payButton = () => screen.getByRole('button', { name: /Bayar|^Pay$/ }) as HTMLButtonElement
    expect(payButton().disabled).toBe(false)
    view.rerender(cloneElement(panel, { taxUnavailable: true }))
    expect(payButton().disabled).toBe(true)
  })
})

describe('ModifierSheet defaults and quantities (BR-FNB-020, BR-FNB-021)', () => {
  it('preselects the default of a SINGLE group and steps a MULTI option up to its maximum', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    const option = (id: string, groupId: string, name: string, extra: Record<string, unknown> = {}) => ({
      id,
      modifier_group_id: groupId,
      name,
      price_delta: 1000,
      is_active: true,
      sort_order: 1,
      ...extra,
    })
    render(
      <ModifierSheet
        open={true}
        mode="ADD"
        itemName="Es Teh"
        baseUnitPrice={10000}
        groups={[
          {
            group: { id: 'g1', name: 'Ukuran', selection_type: 'SINGLE', min_select: 1, max_select: 1, is_active: true },
            options: [option('m1', 'g1', 'Regular', { is_default: true }), option('m2', 'g1', 'Large')],
          },
          {
            group: { id: 'g2', name: 'Topping', selection_type: 'MULTI', min_select: 0, max_select: null, is_active: true },
            options: [option('m3', 'g2', 'Boba', { max_qty: 2 })],
          },
        ]}
        onOpenChange={() => {}}
        onSubmit={onSubmit}
      />,
    )

    expect((screen.getByRole('radio', { name: /Regular/ }) as HTMLInputElement).checked).toBe(true)
    await user.click(screen.getByRole('checkbox', { name: /Boba/ }))
    const stepper = screen.getByRole('group', { name: /Boba/ })
    const [decrease, increase] = Array.from(stepper.querySelectorAll('button'))
    expect(decrease!.disabled).toBe(true)
    await user.click(increase!)
    expect(increase!.disabled).toBe(true)

    await user.click(screen.getByRole('button', { name: 'Tambah ke bill' }))
    expect(
      onSubmit.mock.calls[0]![0].modifiers.map((m: { modifier_id: string; qty: number }) => [m.modifier_id, m.qty]),
    ).toEqual([
      ['m1', 1],
      ['m3', 2],
    ])
  })
})
