// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { fromGraDetail } from './gra-form-state'
import { GraForm } from './GraForm'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const GR_ID = '00000000-0000-4000-8000-000000000101'
const SKU_1 = '00000000-0000-4000-8000-000000000001'
const SKU_2 = '00000000-0000-4000-8000-000000000002'
const UOM_ID = '00000000-0000-4000-8000-000000000011'

const NET_STATES = [
  {
    grLineId: 'grl-1',
    lineNo: 1,
    skuId: SKU_1,
    skuCode: 'SUSU',
    productName: 'Susu UHT',
    uomId: UOM_ID,
    conversionFactor: '1',
    taxable: true,
    qty: '10',
    qtyBonus: '0',
    qtyBase: '10',
    netQtyBase: '10',
    netCostValue: 100000,
    netPpn: 11000,
  },
  {
    grLineId: 'grl-2',
    lineNo: 2,
    skuId: SKU_2,
    skuCode: 'BONUS',
    productName: 'Bonus Item',
    uomId: UOM_ID,
    conversionFactor: '1',
    taxable: true,
    qty: '0',
    qtyBonus: '2',
    qtyBase: '0',
    netQtyBase: '2',
    netCostValue: 0,
    netPpn: 0,
  },
]

const { listGrMock, getGrMock, netStatesMock, saveGraMock, previewGraMock, postGraMock, cancelDocMock } = vi.hoisted(() => ({
  listGrMock: vi.fn(async () => [] as unknown[]),
  getGrMock: vi.fn(async () => null as unknown),
  netStatesMock: vi.fn(async () => [] as unknown[]),
  saveGraMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'gra-1', docNo: 'DRAFT-1' } })),
  previewGraMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: {
      id: 'gra-1',
      docNo: 'DRAFT-1',
      totalCostDelta: 10000,
      totalPpnDelta: 0,
      lines: [{ lineId: 'gral-1', lineNo: 1, costDelta: 10000, stockValueDelta: 6000, cogsDelta: 4000 }],
      applied: false,
    },
  })),
  postGraMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: {
      id: 'gra-1',
      docNo: 'GRA-OUT01-1226-0001',
      totalCostDelta: 10000,
      totalPpnDelta: 0,
      lines: [{ lineId: 'gral-1', lineNo: 1, costDelta: 10000, stockValueDelta: 6000, cogsDelta: 4000 }],
      applied: true,
    },
  })),
  cancelDocMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { docNo: 'DRAFT-GRA' } })),
}))

vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listGrFn: listGrMock,
  getGrFn: getGrMock,
  listGrLineNetStatesFn: netStatesMock,
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: cancelDocMock,
  saveGraDraftFn: saveGraMock,
  previewGraFn: previewGraMock,
  postGraFn: postGraMock,
}))

async function renderForm(props: Partial<React.ComponentProps<typeof GraForm>> = {}) {
  const callbacks = {
    onSaved: vi.fn(),
    onPosted: vi.fn(),
    onClose: vi.fn(),
    onCanceled: vi.fn(),
  }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const view = await renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <GraForm initial={null} canViewCost {...callbacks} {...props} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { ...view, ...callbacks }
}

beforeEach(async () => {
  listGrMock.mockResolvedValue([
    {
      id: GR_ID,
      docNo: 'GR-OUT01-1226-0003',
      status: 'POSTED',
      outletId: OUTLET_A.id,
      businessDate: '2026-11-28',
      supplierId: 'sup-1',
      supplierRef: 'FAK-003',
      noInvoiceReason: null,
      invoiceTotal: 100000,
      totalValue: 100000,
    },
  ])
  getGrMock.mockResolvedValue({ isPkp: false, supplierIsPkp: true })
  netStatesMock.mockResolvedValue(NET_STATES)
  saveGraMock.mockClear()
  previewGraMock.mockClear()
  postGraMock.mockClear()
  cancelDocMock.mockClear()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('GraForm', () => {
  it('loads GR lines on selection and saves REBATE draft with negative valueDelta', async () => {
    const user = userEvent.setup()
    await renderForm()

    await user.click(await screen.findByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0003/ }))

    expect(await screen.findByText(/SUSU — Susu UHT/)).toBeTruthy()

    await user.click(screen.getByRole('combobox', { name: 'Reason' }))
    await user.click(await screen.findByRole('option', { name: 'Rebate' }))

    const amountInput = screen.getByLabelText('Δ Amount SUSU — Susu UHT')
    fireEvent.change(amountInput, { target: { value: '5000' } })
    fireEvent.blur(amountInput)

    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(saveGraMock).toHaveBeenCalledTimes(1))

    const sent = (saveGraMock.mock.calls[0]![0] as { data: { lines: Array<{ valueDelta: number }> } }).data
    expect(sent.lines[0]?.valueDelta).toBe(-5000)
  })

  it('shows Qty mode when Δ Qty is entered and disables Fixed unit price if paid qtyBase is 0', async () => {
    const user = userEvent.setup()
    await renderForm()

    await user.click(await screen.findByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0003/ }))
    await screen.findByText(/BONUS — Bonus Item/)

    await user.click(screen.getByRole('combobox', { name: 'Reason' }))
    await user.click(await screen.findByRole('option', { name: 'Quantity correction' }))

    const qtyInputs = screen.getAllByLabelText('Δ Qty')
    fireEvent.change(qtyInputs[1]!, { target: { value: '2' } })

    expect(screen.getByText('Qty mode')).toBeTruthy()
    const fixedUnitRadio = screen.getByRole('radio', { name: 'Fixed unit price' }) as HTMLButtonElement
    expect(fixedUnitRadio.disabled).toBe(true)
  })

  it('previews stock and COGS split on Post and calls postGraFn and onPosted on confirmation', async () => {
    const user = userEvent.setup()
    const { onPosted } = await renderForm()

    await user.click(await screen.findByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0003/ }))
    await screen.findByText(/SUSU — Susu UHT/)

    const amountInput = screen.getByLabelText('Δ Amount SUSU — Susu UHT')
    fireEvent.change(amountInput, { target: { value: '10000' } })
    fireEvent.blur(amountInput)

    expect(screen.queryByRole('button', { name: 'Post' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await user.click(await screen.findByRole('button', { name: 'Post' }))
    await waitFor(() => expect(previewGraMock).toHaveBeenCalledTimes(1))

    expect(await screen.findByText('Post this GR adjustment?')).toBeTruthy()
    expect(screen.getByText('To stock value')).toBeTruthy()
    expect(screen.getByText('COGS adjustment')).toBeTruthy()

    const dialogButtons = screen.getAllByRole('button', { name: 'Post' })
    await user.click(dialogButtons[dialogButtons.length - 1]!)
    await waitFor(() => expect(postGraMock).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(onPosted).toHaveBeenCalledWith({ id: 'gra-1', docNo: 'GRA-OUT01-1226-0001' }),
    )
  })

  it('cancels a saved GRA draft and hides Cancel draft on an unsaved form', async () => {
    const user = userEvent.setup()
    await renderForm()
    expect(screen.queryByRole('button', { name: 'Cancel draft' })).toBeNull()

    cleanup()
    const draftDetail = {
      id: 'gra-draft',
      docNo: 'DRAFT-GRA',
      status: 'DRAFT' as const,
      cancelReason: null,
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      goodsReceiptId: GR_ID,
      grDocNo: 'GR-OUT01-1226-0003',
      reason: 'BIAYA_SUSULAN' as const,
      isPkp: false,
      note: null,
      totalCostDelta: 0,
      totalPpnDelta: 0,
      lines: [
        {
          id: 'l1',
          lineNo: 1,
          grLineId: 'grl-1',
          skuId: SKU_1,
          skuCode: 'SUSU',
          productName: 'Susu UHT',
          uomId: UOM_ID,
          qtyDelta: '0',
          qtyBonusDelta: '0',
          qtyMode: null,
          valueDelta: 1000,
          ppnDelta: 0,
          costDelta: null,
          stockValueDelta: null,
          cogsDelta: null,
        },
      ],
    }
    const { onCanceled } = await renderForm({
      initial: fromGraDetail(draftDetail, NET_STATES),
      draftDocNo: 'DRAFT-GRA',
    })

    await user.click(await screen.findByRole('button', { name: 'Cancel draft' }))
    await user.type(await screen.findByLabelText('Reason for canceling'), 'need recount')
    await user.click(screen.getAllByRole('button', { name: 'Cancel draft' }).at(-1)!)

    await waitFor(() =>
      expect(cancelDocMock).toHaveBeenCalledWith({
        data: { kind: 'GRA', id: 'gra-draft', reason: 'need recount' },
      }),
    )
    await waitFor(() => expect(onCanceled).toHaveBeenCalledTimes(1))
  })

  it('hides VAT correction reason when source GR supplier is non-PKP and shows it when PKP', async () => {
    const user = userEvent.setup()
    getGrMock.mockResolvedValue({ isPkp: true, supplierIsPkp: false })
    await renderForm()

    await user.click(await screen.findByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0003/ }))
    await user.click(screen.getByRole('combobox', { name: 'Reason' }))
    await screen.findByRole('option', { name: 'Late charge' })
    expect(screen.queryByRole('option', { name: 'VAT correction' })).toBeNull()

    cleanup()
    getGrMock.mockResolvedValue({ isPkp: true, supplierIsPkp: true })
    await renderForm()
    await user.click(await screen.findByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0003/ }))
    await user.click(screen.getByRole('combobox', { name: 'Reason' }))
    expect(await screen.findByRole('option', { name: 'VAT correction' })).toBeTruthy()
  })
})
