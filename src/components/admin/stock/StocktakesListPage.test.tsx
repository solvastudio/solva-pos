// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { stockDocListSearchSchema } from '~/lib/filters/stock-docs'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { StocktakesListPage } from './StocktakesListPage'

const OUTLET_A = { id: 'o-a', code: 'OUT01', name: 'Outlet A' }

const { optionsMock, stocktakesMock } = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  stocktakesMock: vi.fn(async (_arg?: unknown) => ({
    rows: [] as unknown[],
    total: 0,
    window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
  })),
}))

vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listStocktakesPageFn: stocktakesMock,
}))

const SEARCH = stockDocListSearchSchema.parse({})

async function renderPage(search = SEARCH, onSearchChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = await renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <StocktakesListPage search={search} onSearchChange={onSearchChange} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { ...view, onSearchChange }
}

beforeEach(async () => {
  optionsMock.mockResolvedValue([OUTLET_A])
  stocktakesMock.mockClear()
  const defaultRows = [
    { id: 's1', docNo: 'STO-1', status: 'POSTED', outletId: 'o-a', scope: 'ALL', businessDate: '2026-11-20', postedAt: null },
    { id: 's2', docNo: 'STO-2', status: 'POSTED', outletId: 'o-gone', scope: 'ALL', businessDate: '2026-11-20', postedAt: null },
    { id: 's-draft', docNo: 'STO-DRAFT', status: 'DRAFT', outletId: 'o-a', scope: 'SELECTED', businessDate: '2026-11-20', postedAt: null },
  ]
  stocktakesMock.mockResolvedValue({
    rows: defaultRows,
    total: defaultRows.length,
    window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
  })
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('StocktakesListPage', () => {
  it('names the outlet of each stocktake and shows a neutral label for an unknown outlet instead of the raw id', async () => {
    await renderPage()

    expect((await screen.findAllByText('STO-2')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Outlet A').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Other outlet').length).toBeGreaterThan(0)
    expect(screen.queryByText(/o-gone/)).toBeNull()
  })

  it('links all rows (including DRAFT) to detail and links New stocktake to new', async () => {
    await renderPage()
    const draftLink = (await screen.findAllByRole('link', { name: 'STO-DRAFT' }))[0] as HTMLAnchorElement
    const postedLink = screen.getAllByRole('link', { name: 'STO-1' })[0] as HTMLAnchorElement
    const newLink = screen.getByRole('link', { name: 'New stocktake' }) as HTMLAnchorElement

    expect(draftLink.getAttribute('href')).toContain('/acme/admin/stock/documents/stocktakes/s-draft')
    expect(draftLink.getAttribute('href')).not.toContain('/edit')
    expect(postedLink.getAttribute('href')).toContain('/acme/admin/stock/documents/stocktakes/s1')
    expect(newLink.getAttribute('href')).toContain('/acme/admin/stock/documents/stocktakes/new')
  })

  it('filters and paginates Stocktake list', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ({
      id: `s-${i}`,
      docNo: `STO-${i + 1}`,
      status: 'POSTED',
      outletId: 'o-a',
      scope: 'ALL',
      businessDate: '2026-11-20',
      postedAt: null,
    }))
    stocktakesMock.mockResolvedValue({
      rows: fifty,
      total: 120,
      window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
    })
    const { onSearchChange } = await renderPage()
    await screen.findByText('Showing 1–50 of 120')
    expect(stocktakesMock).toHaveBeenLastCalledWith({ data: { page: 1 } })

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(onSearchChange).toHaveBeenCalledWith({ page: 2 })

    await user.click(screen.getByRole('combobox', { name: 'Status' }))
    await user.click(await screen.findByRole('option', { name: 'Posted' }))
    expect(onSearchChange).toHaveBeenCalledWith({ status: 'POSTED' })
  })
})
