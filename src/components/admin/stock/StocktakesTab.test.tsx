// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { StocktakesTab } from './StocktakesTab'

const OUTLET_A = { id: 'o-a', code: 'OUT01', name: 'Outlet A' }

const { optionsMock, stocktakesMock, cancelDocMock } = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  stocktakesMock: vi.fn(async (_arg?: unknown) => ({ rows: [] as unknown[], total: 0 })),
  cancelDocMock: vi.fn(async () => ({ ok: true as const, data: { docNo: 'STO-DRAFT' } })),
}))

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))
vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listStocktakesPageFn: stocktakesMock,
  getStocktakeFn: async () => ({
    id: 's-draft',
    docNo: 'STO-DRAFT',
    status: 'DRAFT',
    outletId: 'o-a',
    lines: [{ lineId: 'l-menu', skuId: 'sku-menu', skuCode: 'NASI', productName: 'Nasi Goreng', snapshotQty: '3', countedQty: null }],
  }),
  listSkuOptionsFn: async () => [
    {
      skuId: 'sku-1',
      skuCode: 'SUSU',
      productName: 'Susu UHT',
      productType: 'RETAIL' as const,
      baseUomId: 'u-pcs',
      baseUomCode: 'pcs',
      uoms: [{ uomId: 'u-pcs', uomCode: 'pcs', factor: '1', isBase: true }],
    },
    {
      skuId: 'sku-menu',
      skuCode: 'NASI',
      productName: 'Nasi Goreng',
      productType: 'MENU_FNB' as const,
      baseUomId: 'u-pcs',
      baseUomCode: 'pcs',
      uoms: [{ uomId: 'u-pcs', uomCode: 'pcs', factor: '1', isBase: true }],
    },
  ],
  lookupStockBarcodeFn: vi.fn(),
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: cancelDocMock,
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
  stocktakesMock.mockClear()
  const defaultRows = [
    { id: 's1', docNo: 'STO-1', status: 'POSTED', outletId: 'o-a', scope: 'ALL', businessDate: '2026-11-20', postedAt: null },
    { id: 's2', docNo: 'STO-2', status: 'POSTED', outletId: 'o-gone', scope: 'ALL', businessDate: '2026-11-20', postedAt: null },
    { id: 's-draft', docNo: 'STO-DRAFT', status: 'DRAFT', outletId: 'o-a', scope: 'SELECTED', businessDate: '2026-11-20', postedAt: null },
  ]
  stocktakesMock.mockResolvedValue({ rows: defaultRows, total: defaultRows.length })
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

  it('keeps MENU_FNB SKUs available in Stocktake count dialog so zeroing legacy stock works', async () => {
    const user = userEvent.setup()
    renderTab()
    await screen.findAllByText('STO-DRAFT')

    await user.click(screen.getAllByRole('button', { name: 'Count' })[0]!)
    expect(await screen.findByLabelText(/NASI —/)).toBeTruthy()
  })

  it('moves draft cancellation into the Count dialog with a required reason', async () => {
    cancelDocMock.mockClear()
    const user = userEvent.setup()
    renderTab()
    await screen.findAllByText('STO-DRAFT')

    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()

    await user.click(screen.getAllByRole('button', { name: 'Count' })[0]!)
    await user.click(await screen.findByRole('button', { name: 'Cancel draft' }))

    const reasonInput = await screen.findByLabelText('Reason for canceling')
    const confirmBtn = screen.getAllByRole('button', { name: 'Cancel draft' }).at(-1)!
    // DESIGN CMP-28: the button stays enabled and an empty reason shows a field error instead.
    await user.click(confirmBtn)
    expect(screen.getByText('Enter a reason for canceling (max. 200 characters).')).toBeTruthy()
    expect(cancelDocMock).not.toHaveBeenCalled()

    await user.type(reasonInput, 'wrong items')
    await user.click(confirmBtn)

    await waitFor(() =>
      expect(cancelDocMock).toHaveBeenCalledWith({
        data: { kind: 'STOCKTAKE', id: 's-draft', reason: 'wrong items' },
      }),
    )
  })

  it('filters and paginates Stocktake list', async () => {
    const user = userEvent.setup()
    const fifty = Array.from({ length: 50 }, (_, i) => ({
      id: `s-${i}`,
      docNo: `STO-${i + 1}`,
      status: 'POSTED',
      outletId: 'o-a',
      scope: 'ALL',
      businessDate: '2026-11-20',
      postedAt: null,
    }))
    stocktakesMock.mockResolvedValue({ rows: fifty, total: 120 })
    renderTab()

    await screen.findByText('Showing 1–50 of 120')
    expect(stocktakesMock).toHaveBeenCalledWith({
      data: expect.objectContaining({ dateFrom: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), dateTo: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), page: 1 }),
    })

    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(stocktakesMock).toHaveBeenLastCalledWith({ data: expect.objectContaining({ page: 2 }) }))

    await user.type(screen.getByLabelText('Search document no., invoice, or product'), 'nasi')
    await waitFor(
      () => expect(stocktakesMock).toHaveBeenLastCalledWith({ data: expect.objectContaining({ q: 'nasi', page: 1 }) }),
      // Debounce plus list re-render can pass the 1 s default when the whole suite runs in parallel.
      { timeout: 3000 },
    )

    await user.click(screen.getByRole('combobox', { name: 'Status' }))
    await user.click(await screen.findByRole('option', { name: 'Posted' }))
    await waitFor(() =>
      expect(stocktakesMock).toHaveBeenLastCalledWith({ data: expect.objectContaining({ status: 'POSTED', page: 1 }) }),
    )
  })
})
