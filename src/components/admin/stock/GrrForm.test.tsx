// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { fromGrrDetail } from './grr-form-state'
import { GrrForm } from './GrrForm'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const SUPPLIER_UMUM = {
  id: '00000000-0000-4000-8000-000000000031',
  name: 'Umum',
  contact: null,
  active: true,
  isSystem: true,
  isPkp: false,
}
const GR_PKP = '00000000-0000-4000-8000-000000000101'
const GR_NON = '00000000-0000-4000-8000-000000000102'
const SKU_1 = '00000000-0000-4000-8000-000000000001'
const UOM_ID = '00000000-0000-4000-8000-000000000011'

const NET_STATES = [
  {
    grLineId: 'grl-1',
    lineNo: 1,
    skuId: SKU_1,
    skuCode: 'SUSU',
    productName: 'Susu UHT',
    uomId: UOM_ID,
    uomCode: 'pcs',
    baseUomCode: 'pcs',
    conversionFactor: '1',
    taxable: true,
    qty: '100',
    qtyBonus: '0',
    qtyBase: '100',
    netQtyBase: '60',
    netCostValue: 110000,
    netPpn: 11000,
  },
]

const { listGrMock, getGrMock, netStatesMock, saveGrrMock, previewGrrMock, postGrrMock, cancelDocMock } = vi.hoisted(() => ({
  listGrMock: vi.fn(async () => [] as unknown[]),
  getGrMock: vi.fn(async (_arg?: unknown) => null as unknown),
  netStatesMock: vi.fn(async () => [] as unknown[]),
  saveGrrMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'grr-1', docNo: 'DRAFT-1', ppnAmount: 2200 } })),
  previewGrrMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: {
      id: 'grr-1',
      docNo: 'DRAFT-1',
      totalValue: 22000,
      ppnAmount: 2200,
      lines: [{ lineId: 'grrl-1', lineNo: 1, costValue: 22000, stockValueDelta: -22000, cogsDelta: 0 }],
      applied: false,
    },
  })),
  postGrrMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: {
      id: 'grr-1',
      docNo: 'GRR-OUT01-1226-0001',
      totalValue: 22000,
      ppnAmount: 2200,
      lines: [{ lineId: 'grrl-1', lineNo: 1, costValue: 22000, stockValueDelta: -22000, cogsDelta: 0 }],
      applied: true,
    },
  })),
  cancelDocMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { docNo: 'DRAFT-GRR' } })),
}))

vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listGrFn: listGrMock,
  getGrFn: getGrMock,
  listGrLineNetStatesFn: netStatesMock,
  listSuppliersFn: async () => [SUPPLIER_UMUM],
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: cancelDocMock,
  saveGrrDraftFn: saveGrrMock,
  previewGrrFn: previewGrrMock,
  postGrrFn: postGrrMock,
}))

async function renderForm(props: Partial<React.ComponentProps<typeof GrrForm>> = {}) {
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
        <GrrForm initial={null} canViewCost {...callbacks} {...props} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { ...view, ...callbacks }
}

beforeEach(async () => {
  listGrMock.mockResolvedValue([
    {
      id: GR_PKP,
      docNo: 'GR-OUT01-1226-0007',
      status: 'POSTED',
      outletId: OUTLET_A.id,
      businessDate: '2026-11-28',
      supplierId: SUPPLIER_UMUM.id,
      supplierRef: 'FAK-007',
      noInvoiceReason: null,
      invoiceTotal: 121000,
      totalValue: 110000,
    },
    {
      id: GR_NON,
      docNo: 'GR-OUT01-1226-0008',
      status: 'POSTED',
      outletId: OUTLET_A.id,
      businessDate: '2026-11-28',
      supplierId: SUPPLIER_UMUM.id,
      supplierRef: 'FAK-008',
      noInvoiceReason: null,
      invoiceTotal: 50000,
      totalValue: 50000,
    },
  ])
  getGrMock.mockImplementation(async (arg?: unknown) => {
    const id = (arg as { data?: { id?: string } } | undefined)?.data?.id
    return { isPkp: id === GR_PKP, supplierIsPkp: id === GR_PKP, supplierId: SUPPLIER_UMUM.id }
  })
  netStatesMock.mockResolvedValue(NET_STATES)
  saveGrrMock.mockClear()
  previewGrrMock.mockClear()
  postGrrMock.mockClear()
  cancelDocMock.mockClear()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('GrrForm', () => {
  it('shows Return VAT on PKP GR, sends null before edited, hides on non-PKP GR, and posts via preview', async () => {
    const user = userEvent.setup()
    const { onPosted } = await renderForm()

    await user.click(await screen.findByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0007/ }))
    expect(await screen.findByLabelText('Return VAT')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Return qty'), { target: { value: '20' } })
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(saveGrrMock).toHaveBeenCalledTimes(1))
    const saved = (saveGrrMock.mock.calls[0]![0] as { data: { ppnAmount: number | null } }).data
    expect(saved.ppnAmount).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Post' }))
    await waitFor(() => expect(previewGrrMock).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Post this purchase return?')).toBeTruthy()

    const dialogButtons = screen.getAllByRole('button', { name: 'Post' })
    await user.click(dialogButtons[dialogButtons.length - 1]!)
    await waitFor(() => expect(postGrrMock).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(onPosted).toHaveBeenCalledWith({ id: 'grr-1', docNo: 'GRR-OUT01-1226-0001' }),
    )

    cleanup()
    await renderForm()
    await user.click(await screen.findByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0008/ }))
    await screen.findByText(/SUSU — Susu UHT/)
    expect(screen.queryByLabelText('Return VAT')).toBeNull()
  })

  it('cancels a saved GRR draft and hides Cancel draft on an unsaved form', async () => {
    const user = userEvent.setup()
    await renderForm()
    expect(screen.queryByRole('button', { name: 'Cancel draft' })).toBeNull()

    cleanup()
    const draftDetail = {
      id: 'grr-draft',
      docNo: 'DRAFT-GRR',
      status: 'DRAFT' as const,
      cancelReason: null,
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      goodsReceiptId: GR_PKP,
      grDocNo: 'GR-OUT01-1226-0007',
      supplierId: SUPPLIER_UMUM.id,
      isPkp: true,
      ppnAmount: 0,
      note: null,
      totalValue: 0,
      lines: [
        {
          id: 'l1',
          lineNo: 1,
          grLineId: 'grl-1',
          skuId: SKU_1,
          skuCode: 'SKU-1',
          productName: 'Item',
          uomId: UOM_ID,
          qty: '5',
          qtyBase: '5',
          ppnAlloc: 0,
          costValue: null,
          stockValueDelta: null,
          cogsDelta: null,
        },
      ],
    }
    const { onCanceled } = await renderForm({
      initial: fromGrrDetail(draftDetail, NET_STATES),
      draftDocNo: 'DRAFT-GRR',
    })

    await user.click(await screen.findByRole('button', { name: 'Cancel draft' }))
    await user.type(await screen.findByLabelText('Reason for canceling'), 'vendor kept items')
    await user.click(screen.getAllByRole('button', { name: 'Cancel draft' }).at(-1)!)

    await waitFor(() =>
      expect(cancelDocMock).toHaveBeenCalledWith({
        data: { kind: 'GRR', id: 'grr-draft', reason: 'vendor kept items' },
      }),
    )
    await waitFor(() => expect(onCanceled).toHaveBeenCalledTimes(1))
  })

  it('rejects dot-decimal qty in id-ID and blocks draft save (DESIGN CMP-28)', async () => {
    const user = userEvent.setup()
    await renderForm()

    await user.click(await screen.findByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0007/ }))
    await screen.findByText(/SUSU — Susu UHT/)

    await changeLocale('id-ID')
    fireEvent.change(await screen.findByLabelText('Qty retur'), { target: { value: '1.5' } })

    expect(await screen.findByText('Gunakan koma untuk desimal (mis. 1,5).')).toBeTruthy()
    const save = screen.getByRole('button', { name: 'Simpan draft' }) as HTMLButtonElement
    expect(save.disabled).toBe(false)
    saveGrrMock.mockClear()
    await user.click(save)
    expect(saveGrrMock).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(screen.getByLabelText('Qty retur'))
  })

  it('hides Return VAT when outlet is PKP but GR supplier is non-PKP', async () => {
    const user = userEvent.setup()
    getGrMock.mockResolvedValue({ isPkp: true, supplierIsPkp: false, supplierId: SUPPLIER_UMUM.id })
    await renderForm()

    await user.click(await screen.findByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0007/ }))
    await screen.findByText(/SUSU — Susu UHT/)
    expect(screen.queryByLabelText('Return VAT')).toBeNull()
  })
})
