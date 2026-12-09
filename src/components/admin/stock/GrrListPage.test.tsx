// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { stockDocListSearchSchema } from '~/lib/filters/stock-docs'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { GrrListPage } from './GrrListPage'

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

const { listGrrMock } = vi.hoisted(() => ({
  listGrrMock: vi.fn(async (_arg?: unknown) => ({
    rows: [] as unknown[],
    total: 0,
    window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
  })),
}))

vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: async () => [OUTLET_A],
}))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listGrrPageFn: listGrrMock,
  listSuppliersFn: async () => [SUPPLIER_UMUM],
}))

const SEARCH = stockDocListSearchSchema.parse({})

async function renderPage(search = SEARCH, onSearchChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = await renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <GrrListPage search={search} onSearchChange={onSearchChange} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { ...view, onSearchChange }
}

beforeEach(async () => {
  const defaultRows = [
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
  ]
  listGrrMock.mockClear()
  listGrrMock.mockResolvedValue({
    rows: defaultRows,
    total: defaultRows.length,
    window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
  })
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('GrrListPage', () => {
  it('lists posted returns with receipt and supplier', async () => {
    await renderPage()
    expect((await screen.findAllByText('GRR-OUT01-1226-0001')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('GR-OUT01-1226-0007').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Umum').length).toBeGreaterThan(0)
  })

  it('links DRAFT docNo to edit, POSTED docNo to detail, and New purchase return to new', async () => {
    listGrrMock.mockResolvedValue({
      rows: [
        {
          id: 'grr-draft',
          docNo: 'DRAFT-GRR-1',
          status: 'DRAFT',
          outletId: OUTLET_A.id,
          businessDate: '2026-12-01',
          goodsReceiptId: GR_PKP,
          grDocNo: 'GR-OUT01-1226-0007',
          supplierId: SUPPLIER_UMUM.id,
          totalValue: 0,
        },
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
      ],
      total: 2,
      window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: false },
    })

    await renderPage()
    const draftLink = (await screen.findAllByRole('link', { name: 'DRAFT-GRR-1' }))[0] as HTMLAnchorElement
    const postedLink = screen.getAllByRole('link', { name: 'GRR-OUT01-1226-0001' })[0] as HTMLAnchorElement
    const newLink = screen.getByRole('link', { name: 'New purchase return' }) as HTMLAnchorElement

    expect(draftLink.getAttribute('href')).toContain('/acme/admin/stock/documents/purchase-returns/grr-draft/edit')
    expect(postedLink.getAttribute('href')).toContain('/acme/admin/stock/documents/purchase-returns/grr-posted')
    expect(postedLink.getAttribute('href')).not.toContain('/edit')
    expect(newLink.getAttribute('href')).toContain('/acme/admin/stock/documents/purchase-returns/new')
  })

  it('updates status filter, paginates, and queries server without dates by default', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ({
      id: `grr-${i}`,
      docNo: `GRR-${i + 1}`,
      status: 'POSTED',
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      goodsReceiptId: GR_PKP,
      grDocNo: 'GR-OUT01-1226-0007',
      supplierId: SUPPLIER_UMUM.id,
      totalValue: 0,
    }))
    listGrrMock.mockResolvedValue({
      rows: fifty,
      total: 120,
      window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
    })
    const { onSearchChange } = await renderPage()
    await screen.findByText('Showing 1–50 of 120')
    expect(listGrrMock).toHaveBeenLastCalledWith({ data: { page: 1 } })

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(onSearchChange).toHaveBeenCalledWith({ page: 2 })

    await user.click(screen.getByRole('combobox', { name: 'Status' }))
    await user.click(await screen.findByRole('option', { name: 'Posted' }))
    expect(onSearchChange).toHaveBeenCalledWith({ status: 'POSTED' })
  })
})
