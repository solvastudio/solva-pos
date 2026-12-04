// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { StocktakesTab } from './StocktakesTab'

const OUTLET_A = { id: 'o-a', code: 'OUT01', name: 'Outlet A' }

const { optionsMock, stocktakesMock } = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  stocktakesMock: vi.fn(async () => [] as unknown[]),
}))

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))
vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listStocktakesFn: stocktakesMock,
  getStocktakeFn: async () => null,
  listSkuOptionsFn: async () => [],
  lookupStockBarcodeFn: vi.fn(),
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStocktakeFn: vi.fn(),
  createStocktakeFn: vi.fn(),
  postStocktakeFn: vi.fn(),
  saveStocktakeCountsFn: vi.fn(),
}))

function renderTab() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <StocktakesTab />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  optionsMock.mockResolvedValue([OUTLET_A])
  stocktakesMock.mockResolvedValue([
    { id: 's1', docNo: 'STO-1', status: 'POSTED', outletId: 'o-a', scope: 'ALL', businessDate: '2026-11-20', postedAt: null },
    { id: 's2', docNo: 'STO-2', status: 'POSTED', outletId: 'o-gone', scope: 'ALL', businessDate: '2026-11-20', postedAt: null },
  ])
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('StocktakesTab', () => {
  it('names the outlet of each stocktake and shows a neutral label for an unknown outlet instead of the raw id', async () => {
    renderTab()

    // The list is rendered once per layout (table and cards), so texts appear more than once.
    expect((await screen.findAllByText('STO-2')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Outlet A').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Other outlet').length).toBeGreaterThan(0)
    expect(screen.queryByText(/o-gone/)).toBeNull()
  })
})
