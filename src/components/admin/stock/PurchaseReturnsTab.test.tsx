// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { PurchaseReturnsTab } from './PurchaseReturnsTab'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const SUPPLIER_UMUM = {
  id: '00000000-0000-4000-8000-000000000031',
  name: 'Umum',
  contact: null,
  active: true,
  isSystem: true,
}
const GR_PKP = '00000000-0000-4000-8000-000000000101'
const GR_NON = '00000000-0000-4000-8000-000000000102'
const SKU_1 = '00000000-0000-4000-8000-000000000001'
const UOM_ID = '00000000-0000-4000-8000-000000000011'

const {
  listGrrMock,
  listGrMock,
  getGrMock,
  netStatesMock,
  saveGrrMock,
  previewGrrMock,
  postGrrMock,
} = vi.hoisted(() => ({
  listGrrMock: vi.fn(async () => [] as unknown[]),
  listGrMock: vi.fn(async () => [] as unknown[]),
  getGrMock: vi.fn(async () => null as unknown),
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
}))

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))
vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: async () => [OUTLET_A],
}))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listGrrFn: listGrrMock,
  getGrrFn: vi.fn(async () => null),
  listGrFn: listGrMock,
  getGrFn: getGrMock,
  listGrLineNetStatesFn: netStatesMock,
  listSuppliersFn: async () => [SUPPLIER_UMUM],
  listSkuOptionsFn: async () => [
    {
      skuId: SKU_1,
      skuCode: 'SUSU',
      productName: 'Susu UHT',
      productType: 'RETAIL' as const,
      baseUomId: UOM_ID,
      baseUomCode: 'pcs',
      taxable: true,
    },
  ],
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  saveGrrDraftFn: saveGrrMock,
  previewGrrFn: previewGrrMock,
  postGrrFn: postGrrMock,
}))

function renderTab(canViewCost = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <PurchaseReturnsTab
          canViewCost={canViewCost}
          prefillGoodsReceiptId={null}
          onPrefillConsumed={() => {}}
        />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  listGrrMock.mockResolvedValue([
    {
      id: 'grr-posted',
      docNo: 'GRR-OUT01-1226-0001',
      status: 'POSTED',
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      goodsReceiptId: GR_PKP,
      grDocNo: 'GR-OUT01-1226-0007',
      supplierId: SUPPLIER_UMUM.id,
      totalValue: 22000,
    },
  ])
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
    return { isPkp: id === GR_PKP, supplierId: SUPPLIER_UMUM.id }
  })
  netStatesMock.mockResolvedValue([
    {
      grLineId: 'grl-1',
      lineNo: 1,
      skuId: SKU_1,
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
  ])
  saveGrrMock.mockClear()
  previewGrrMock.mockClear()
  postGrrMock.mockClear()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('PurchaseReturnsTab', () => {
  it('lists posted returns with receipt and supplier', async () => {
    renderTab()
    expect((await screen.findAllByText('GRR-OUT01-1226-0001')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('GR-OUT01-1226-0007').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Umum').length).toBeGreaterThan(0)
  })

  it('shows Return VAT on PKP GR, sends null before edited, hides on non-PKP GR, and posts via preview', async () => {
    const user = userEvent.setup()
    renderTab(true)
    await screen.findAllByText('GRR-OUT01-1226-0001')

    await user.click(screen.getByRole('button', { name: 'New purchase return' }))
    await user.click(screen.getByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0007/ }))
    expect(await screen.findByLabelText('Return VAT')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Return qty'), { target: { value: '20' } })
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await vi.waitFor(() => expect(saveGrrMock).toHaveBeenCalledTimes(1))
    const saved = (saveGrrMock.mock.calls[0]![0] as { data: { ppnAmount: number | null } }).data
    expect(saved.ppnAmount).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Post' }))
    await vi.waitFor(() => expect(previewGrrMock).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Post this purchase return?')).toBeTruthy()

    const dialogButtons = screen.getAllByRole('button', { name: 'Post' })
    await user.click(dialogButtons[dialogButtons.length - 1]!)
    await vi.waitFor(() => expect(postGrrMock).toHaveBeenCalledTimes(1))

    await user.click(screen.getByRole('button', { name: 'New purchase return' }))
    await user.click(screen.getByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0008/ }))
    await screen.findByText(/SUSU — Susu UHT/)
    expect(screen.queryByLabelText('Return VAT')).toBeNull()
  })
})
