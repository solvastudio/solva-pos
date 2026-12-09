// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { stockDocListSearchSchema } from '~/lib/filters/stock-docs'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { TransfersListPage } from './TransfersListPage'

const OUTLET_A = { id: 'o-a', code: 'OUT01', name: 'Outlet A', legalEntityId: 'le-1' }
const OUTLET_B = { id: 'o-b', code: 'OUT02', name: 'Outlet B', legalEntityId: 'le-1' }

const { optionsMock, destinationsMock, transfersMock } = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  destinationsMock: vi.fn(async () => [] as unknown[]),
  transfersMock: vi.fn(async (_arg?: unknown) => ({
    rows: [] as unknown[],
    total: 0,
    window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
  })),
}))

vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listTransfersPageFn: transfersMock,
  listTransferDestinationsFn: destinationsMock,
}))

const SEARCH = stockDocListSearchSchema.parse({})

async function renderPage(search = SEARCH, onSearchChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = await renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <TransfersListPage search={search} onSearchChange={onSearchChange} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { ...view, onSearchChange }
}

beforeEach(async () => {
  optionsMock.mockResolvedValue([OUTLET_A])
  destinationsMock.mockResolvedValue([OUTLET_A, OUTLET_B])
  transfersMock.mockClear()
  const defaultRows = [
    { id: 't1', docNo: 'TRF-1', status: 'SENT', fromOutletId: 'o-a', toOutletId: 'o-b', businessDate: '2026-11-20' },
    { id: 't2', docNo: 'TRF-2', status: 'SENT', fromOutletId: 'o-b', toOutletId: 'o-a', businessDate: '2026-11-20' },
    { id: 't3', docNo: 'TRF-3', status: 'RECEIVED', fromOutletId: 'o-a', toOutletId: 'o-gone', businessDate: '2026-11-20' },
  ]
  transfersMock.mockResolvedValue({
    rows: defaultRows,
    total: defaultRows.length,
    window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
  })
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('TransfersListPage', () => {
  it('shows a neutral label instead of the raw id for an unknown outlet', async () => {
    await renderPage()

    expect((await screen.findAllByText('Outlet A → Outlet B')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Outlet B → Outlet A').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Outlet A → Other outlet').length).toBeGreaterThan(0)
    expect(screen.queryByText(/o-gone/)).toBeNull()
  })

  it('displays canceled reason on rows and links docNo and New transfer', async () => {
    transfersMock.mockResolvedValue({
      rows: [
        { id: 't-draft', docNo: 'DRAFT-TRF', status: 'DRAFT', fromOutletId: 'o-a', toOutletId: 'o-b', businessDate: '2026-11-20', cancelReason: null },
        { id: 't-canc', docNo: 'DRAFT-TRF-C', status: 'CANCELED', fromOutletId: 'o-a', toOutletId: 'o-b', businessDate: '2026-11-20', cancelReason: 'wrong dest' },
      ],
      total: 2,
      window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: false },
    })

    await renderPage()
    expect((await screen.findAllByText('Canceled: wrong dest')).length).toBeGreaterThan(0)

    const draftLink = screen.getAllByRole('link', { name: 'DRAFT-TRF' })[0] as HTMLAnchorElement
    const newLink = screen.getByRole('link', { name: 'New transfer' }) as HTMLAnchorElement
    expect(draftLink.getAttribute('href')).toContain('/acme/admin/stock/documents/transfers/t-draft')
    expect(newLink.getAttribute('href')).toContain('/acme/admin/stock/documents/transfers/new')
  })

  it('filters and paginates Transfer list', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ({
      id: `t-${i}`,
      docNo: `TRF-${i + 1}`,
      status: 'SENT',
      fromOutletId: 'o-a',
      toOutletId: 'o-b',
      businessDate: '2026-11-20',
    }))
    transfersMock.mockResolvedValue({
      rows: fifty,
      total: 120,
      window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
    })
    const { onSearchChange } = await renderPage()
    await screen.findByText('Showing 1–50 of 120')
    expect(transfersMock).toHaveBeenLastCalledWith({ data: { page: 1 } })

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(onSearchChange).toHaveBeenCalledWith({ page: 2 })

    await user.click(screen.getByRole('combobox', { name: 'Status' }))
    await user.click(await screen.findByRole('option', { name: 'Sent' }))
    expect(onSearchChange).toHaveBeenCalledWith({ status: 'SENT' })
  })
})
