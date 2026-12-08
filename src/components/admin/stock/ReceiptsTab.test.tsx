// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { ReceiptsTab } from './ReceiptsTab'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const SUPPLIER_UMUM = {
  id: '00000000-0000-4000-8000-000000000031',
  name: 'Umum',
  contact: null,
  active: true,
  isSystem: true,
}

const {
  optionsMock,
  receiptsMock,
  suppliersMock,
  outletCtxMock,
  lookupMock,
  saveDraftMock,
  postGrMock,
} = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  receiptsMock: vi.fn(async () => [] as unknown[]),
  suppliersMock: vi.fn(async () => [] as unknown[]),
  outletCtxMock: vi.fn(async () => ({ isPkp: false })),
  lookupMock: vi.fn(async (_arg?: unknown) => null as unknown),
  saveDraftMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'draft-1', docNo: 'DRAFT-1', warnings: [] as unknown[] } })),
  postGrMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'draft-1', docNo: 'GR-OUT01-1226-0001', totalValue: 1000, invoiceTotal: 1000, applied: true } })),
}))

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))
vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listGrFn: receiptsMock,
  getGrFn: vi.fn(async () => null),
  getGrOutletContextFn: outletCtxMock,
  listSuppliersFn: suppliersMock,
  listSkuOptionsFn: async () => [
    {
      skuId: '00000000-0000-4000-8000-000000000001',
      skuCode: 'SUSU',
      productName: 'Susu UHT',
      productType: 'RETAIL' as const,
      baseUomId: '00000000-0000-4000-8000-000000000011',
      baseUomCode: 'pcs',
      taxable: true,
    },
    {
      skuId: '00000000-0000-4000-8000-000000000002',
      skuCode: 'NASI',
      productName: 'Nasi Goreng',
      productType: 'MENU_FNB' as const,
      baseUomId: '00000000-0000-4000-8000-000000000011',
      baseUomCode: 'pcs',
      taxable: false,
    },
  ],
  lookupStockBarcodeFn: lookupMock,
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  postGrFn: postGrMock,
  saveGrDraftFn: saveDraftMock,
  updateGrHeaderFn: vi.fn(async () => ({ ok: true as const, data: { id: 'g1' } })),
}))

function renderTab(props: { canViewCost?: boolean; canCostAdjust?: boolean } = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ReceiptsTab canViewCost={props.canViewCost ?? true} canCostAdjust={props.canCostAdjust ?? false} />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  optionsMock.mockResolvedValue([OUTLET_A])
  suppliersMock.mockResolvedValue([SUPPLIER_UMUM])
  saveDraftMock.mockClear()
  saveDraftMock.mockResolvedValue({ ok: true, data: { id: 'draft-1', docNo: 'DRAFT-1', warnings: [] } })
  receiptsMock.mockResolvedValue([
    {
      id: 'g1',
      docNo: 'GR-1',
      status: 'POSTED',
      outletId: OUTLET_A.id,
      businessDate: '2026-11-20',
      supplierId: SUPPLIER_UMUM.id,
      supplierRef: 'FAK-001',
      noInvoiceReason: null,
      invoiceTotal: 10000,
      totalValue: 10000,
    },
    {
      id: 'g2',
      docNo: 'GR-2',
      status: 'POSTED',
      outletId: 'o-gone',
      businessDate: '2026-11-20',
      supplierId: SUPPLIER_UMUM.id,
      supplierRef: null,
      noInvoiceReason: 'Pasar',
      invoiceTotal: 25000,
      totalValue: 25000,
    },
  ])
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('ReceiptsTab', () => {
  it('shows invoice number and invoice total in the list, and shows No invoice when supplierRef is null', async () => {
    renderTab()

    expect((await screen.findAllByText('GR-1')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('FAK-001').length).toBeGreaterThan(0)
    expect(screen.getAllByText('No invoice').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Other outlet').length).toBeGreaterThan(0)
    expect(screen.queryByText(/o-gone/)).toBeNull()
  })

  it('defaults to Umum supplier, previews invoice total, and saves draft with supplierId and without businessDate', async () => {
    const user = userEvent.setup()
    renderTab()
    await screen.findAllByText('GR-1')

    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    await user.click(screen.getByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))

    await user.click(screen.getByRole('combobox', { name: 'Item' }))
    await user.click(await screen.findByRole('option', { name: /Susu UHT/ }))

    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText('Unit price'), { target: { value: '2000' } })
    fireEvent.blur(screen.getByLabelText('Unit price'))

    expect(screen.getAllByText(/10,000/).length).toBeGreaterThan(0)

    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await vi.waitFor(() => expect(saveDraftMock).toHaveBeenCalledTimes(1))

    const sentPayload = (saveDraftMock.mock.calls[0]![0] as { data: Record<string, unknown> }).data
    expect(sentPayload.supplierId).toBe(SUPPLIER_UMUM.id)
    expect(sentPayload).not.toHaveProperty('businessDate')
  })

  it('displays duplicateInvoice warning returned by saveGrDraftFn', async () => {
    const user = userEvent.setup()
    saveDraftMock.mockResolvedValueOnce({
      ok: true,
      data: {
        id: 'draft-dup',
        docNo: 'DRAFT-DUP',
        warnings: [{ key: 'admin.stock.warn.duplicateInvoice', params: { docNo: 'GR-OUT01-1126-0001' } }],
      },
    })
    renderTab()
    await screen.findAllByText('GR-1')

    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    await user.click(screen.getByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await user.click(screen.getByRole('combobox', { name: 'Item' }))
    await user.click(await screen.findByRole('option', { name: /Susu UHT/ }))
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '1' } })

    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await screen.findByText(/already used on GR-OUT01-1126-0001/)).toBeTruthy()
  })

  it('hides the Line cost column when canViewCost is false and shows it when true', async () => {
    const user = userEvent.setup()
    renderTab({ canViewCost: false })
    await screen.findAllByText('GR-1')
    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    expect(screen.queryByText('Line cost')).toBeNull()

    cleanup()
    renderTab({ canViewCost: true })
    await screen.findAllByText('GR-1')
    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    expect(screen.getByText('Line cost')).toBeTruthy()
  })

  it('toggles between Invoice no. and Reason for no invoice via the No invoice checkbox', async () => {
    const user = userEvent.setup()
    renderTab()
    await screen.findAllByText('GR-1')

    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    expect(screen.getByLabelText('Invoice no.')).toBeTruthy()
    expect(screen.queryByLabelText('Reason for no invoice')).toBeNull()

    await user.click(screen.getByRole('checkbox', { name: 'No invoice' }))
    expect(screen.queryByLabelText('Invoice no.')).toBeNull()
    expect(screen.getByLabelText('Reason for no invoice')).toBeTruthy()
  })
})
