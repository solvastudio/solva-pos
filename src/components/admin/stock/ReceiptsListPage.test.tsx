// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { stockDocListSearchSchema } from '~/lib/filters/stock-docs'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { ReceiptsListPage } from './ReceiptsListPage'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const SUPPLIER_UMUM = {
  id: '00000000-0000-4000-8000-000000000031',
  name: 'Umum',
  contact: null,
  active: true,
  isSystem: true,
  isPkp: false,
}

const { optionsMock, receiptsMock, suppliersMock } = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  receiptsMock: vi.fn(async (_arg?: unknown) => ({
    rows: [] as unknown[],
    total: 0,
    window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
  })),
  suppliersMock: vi.fn(async () => [] as unknown[]),
}))

vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listGrPageFn: receiptsMock,
  listSuppliersFn: suppliersMock,
}))

const SEARCH = stockDocListSearchSchema.parse({})

async function renderPage(
  search = SEARCH,
  onSearchChange = vi.fn(),
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = await renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ReceiptsListPage search={search} onSearchChange={onSearchChange} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { ...view, onSearchChange }
}

beforeEach(async () => {
  optionsMock.mockResolvedValue([OUTLET_A])
  suppliersMock.mockResolvedValue([SUPPLIER_UMUM])
  receiptsMock.mockClear()
  const defaultRows = [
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
  ]
  receiptsMock.mockResolvedValue({
    rows: defaultRows,
    total: defaultRows.length,
    window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
  })
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('ReceiptsListPage', () => {
  it('shows invoice number and invoice total in the list, and shows No invoice when supplierRef is null', async () => {
    await renderPage()

    expect((await screen.findAllByText('GR-1')).length).toBeGreaterThan(0)
    expect(screen.getByRole('heading', { level: 1, name: 'Goods receipt' })).toBeTruthy()
    expect(screen.getAllByText('FAK-001').length).toBeGreaterThan(0)
    expect(screen.getAllByText('No invoice').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Other outlet').length).toBeGreaterThan(0)
    expect(screen.queryByText(/o-gone/)).toBeNull()
  })

  it('links DRAFT docNo to edit, POSTED docNo to detail, and New receipt to new', async () => {
    receiptsMock.mockResolvedValue({
      rows: [
        {
          id: 'd1',
          docNo: 'DRAFT-1',
          status: 'DRAFT',
          outletId: OUTLET_A.id,
          businessDate: '2026-11-20',
          supplierId: SUPPLIER_UMUM.id,
          supplierRef: null,
          noInvoiceReason: null,
          invoiceTotal: 0,
          totalValue: 0,
        },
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
      ],
      total: 2,
      window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: false },
    })

    await renderPage()
    const draftLink = (await screen.findAllByRole('link', { name: 'DRAFT-1' }))[0] as HTMLAnchorElement
    const postedLink = screen.getAllByRole('link', { name: 'GR-1' })[0] as HTMLAnchorElement
    const newLink = screen.getByRole('link', { name: 'New receipt' }) as HTMLAnchorElement

    expect(draftLink.getAttribute('href')).toContain('/acme/admin/stock/documents/receipts/d1/edit')
    expect(postedLink.getAttribute('href')).toContain('/acme/admin/stock/documents/receipts/g1')
    expect(postedLink.getAttribute('href')).not.toContain('/edit')
    expect(newLink.getAttribute('href')).toContain('/acme/admin/stock/documents/receipts/new')
  })

  it('omits dates from server query when URL has none, and sends dateFrom/dateTo when URL has both', async () => {
    await renderPage(SEARCH)
    await vi.waitFor(() => expect(receiptsMock).toHaveBeenLastCalledWith({ data: { page: 1 } }))

    cleanup()
    receiptsMock.mockClear()
    await renderPage(stockDocListSearchSchema.parse({ from: '2026-11-01', to: '2026-11-30' }))
    await vi.waitFor(() =>
      expect(receiptsMock).toHaveBeenLastCalledWith({
        data: { dateFrom: '2026-11-01', dateTo: '2026-11-30', page: 1 },
      }),
    )
  })

  it('shows the server default-range text only when window.defaulted is true', async () => {
    await renderPage()
    expect(await screen.findByText(/Showing documents from 11\/10\/2026 to 12\/09\/2026/)).toBeTruthy()

    cleanup()
    receiptsMock.mockResolvedValue({
      rows: [],
      total: 0,
      window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: false },
    })
    await renderPage(stockDocListSearchSchema.parse({ from: '2026-11-10', to: '2026-12-09' }))
    await vi.waitFor(() => expect(receiptsMock).toHaveBeenCalled())
    expect(screen.queryByText(/Showing documents from/)).toBeNull()
  })

  it('enables Next when total exceeds page size and reports the next page', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ({
      id: `gr-${i}`,
      docNo: `GR-${i + 1}`,
      status: 'POSTED',
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      supplierId: SUPPLIER_UMUM.id,
      supplierRef: null,
      noInvoiceReason: 'x',
      invoiceTotal: 1000,
      totalValue: 1000,
    }))
    receiptsMock.mockResolvedValue({
      rows: fifty,
      total: 120,
      window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
    })
    const { onSearchChange } = await renderPage()
    await screen.findByText('Showing 1–50 of 120')

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(onSearchChange).toHaveBeenCalledWith({ page: 2 })
  })

  it('updates the status filter immediately', async () => {
    const { onSearchChange } = await renderPage()
    await screen.findAllByText('GR-1')

    const user = userEvent.setup()
    await user.click(screen.getByRole('combobox', { name: 'Status' }))
    await user.click(await screen.findByRole('option', { name: 'Posted' }))
    expect(onSearchChange).toHaveBeenCalledWith({ status: 'POSTED' })
  })
})
