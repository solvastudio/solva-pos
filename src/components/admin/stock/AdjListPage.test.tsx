// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { stockDocListSearchSchema } from '~/lib/filters/stock-docs'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { AdjListPage } from './AdjListPage'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }

const { listAdjMock } = vi.hoisted(() => ({
  listAdjMock: vi.fn(async (_arg?: unknown) => ({
    rows: [] as unknown[],
    total: 0,
    window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
  })),
}))

vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: async () => [OUTLET_A],
}))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listAdjPageFn: listAdjMock,
}))

const SEARCH = stockDocListSearchSchema.parse({})

async function renderPage(search = SEARCH, onSearchChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = await renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AdjListPage search={search} onSearchChange={onSearchChange} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { ...view, onSearchChange }
}

beforeEach(async () => {
  listAdjMock.mockClear()
  listAdjMock.mockResolvedValue({
    rows: [],
    total: 0,
    window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
  })
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('AdjListPage', () => {
  it('links DRAFT docNo to edit, POSTED docNo to detail, New stock adjustment to new, and hides supplier filter', async () => {
    listAdjMock.mockResolvedValue({
      rows: [
        {
          id: 'adj-draft',
          docNo: 'DRAFT-ADJ-1',
          status: 'DRAFT',
          outletId: OUTLET_A.id,
          businessDate: '2026-12-01',
          reason: 'RUSAK',
          lineCount: 1,
        },
        {
          id: 'adj-posted',
          docNo: 'ADJ-OUT01-1226-0001',
          status: 'POSTED',
          outletId: OUTLET_A.id,
          businessDate: '2026-12-01',
          reason: 'RUSAK',
          lineCount: 2,
        },
      ],
      total: 2,
      window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: false },
    })

    await renderPage()
    const draftLink = (await screen.findAllByRole('link', { name: 'DRAFT-ADJ-1' }))[0] as HTMLAnchorElement
    const postedLink = screen.getAllByRole('link', { name: 'ADJ-OUT01-1226-0001' })[0] as HTMLAnchorElement
    const newLink = screen.getByRole('link', { name: 'New stock adjustment' }) as HTMLAnchorElement

    expect(draftLink.getAttribute('href')).toContain('/acme/admin/stock/documents/stock-adjustments/adj-draft/edit')
    expect(postedLink.getAttribute('href')).toContain('/acme/admin/stock/documents/stock-adjustments/adj-posted')
    expect(postedLink.getAttribute('href')).not.toContain('/edit')
    expect(newLink.getAttribute('href')).toContain('/acme/admin/stock/documents/stock-adjustments/new')
    expect(screen.queryByRole('combobox', { name: 'Supplier' })).toBeNull()
  })

  it('updates status filter, paginates, and queries server without dates by default', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ({
      id: `adj-${i}`,
      docNo: `ADJ-${i + 1}`,
      status: 'POSTED',
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      reason: 'RUSAK',
      lineCount: 1,
    }))
    listAdjMock.mockResolvedValue({
      rows: fifty,
      total: 120,
      window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
    })
    const { onSearchChange } = await renderPage()
    await screen.findByText('Showing 1–50 of 120')
    expect(listAdjMock).toHaveBeenLastCalledWith({ data: { page: 1 } })

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(onSearchChange).toHaveBeenCalledWith({ page: 2 })

    await user.click(screen.getByRole('combobox', { name: 'Status' }))
    await user.click(await screen.findByRole('option', { name: 'Draft' }))
    expect(onSearchChange).toHaveBeenCalledWith({ status: 'DRAFT' })
  })
})
