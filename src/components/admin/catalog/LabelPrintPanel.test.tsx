// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import type { LabelSearch } from '~/lib/filters/catalog'
import { LabelPrintPanel } from './LabelPrintPanel'

const { listRowsMock, printableMock } = vi.hoisted(() => ({
  listRowsMock: vi.fn(),
  printableMock: vi.fn(),
}))

vi.mock('~/functions/catalog/catalog-read.fn', () => ({
  listLabelRowsFn: listRowsMock,
  listPrintableLabelRowsFn: printableMock,
}))
vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: vi.fn(async () => [{ id: 'o1', code: 'OUTA', name: 'Outlet A' }]),
}))
vi.mock('~/queries/catalog.queries', () => ({
  categoriesQueryOptions: () => ({ queryKey: ['categories'], queryFn: async () => [] }),
}))

const sabun = {
  skuUomId: 'su1',
  skuCode: 'SABUN',
  productName: 'Sabun',
  variantLabel: null,
  uomCode: 'pcs',
  price: 5000,
  barcode: '8991001000002',
}
const sampo = { ...sabun, skuUomId: 'su2', skuCode: 'SAMPO', productName: 'Sampo', barcode: '8991001000019' }

const NO_FILTER: LabelSearch = { type: 'ALL', sellable: 'ALL' }

function renderPanel(onFiltersChange: (patch: Partial<LabelSearch>) => void = () => {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = (filters: LabelSearch) => (
    <QueryClientProvider client={client}>
      <LabelPrintPanel tenantSlug="acme" filters={filters} onFiltersChange={onFiltersChange} />
    </QueryClientProvider>
  )
  const utils = render(view(NO_FILTER))
  return { setFilters: (filters: LabelSearch) => utils.rerender(view(filters)) }
}

const sabunQty = () =>
  screen.getAllByRole('spinbutton', { name: 'Quantity SABUN pcs' })[0] as HTMLInputElement

describe('LabelPrintPanel', () => {
  beforeEach(async () => {
    await changeLocale('en-US')
    listRowsMock.mockReset()
    printableMock.mockReset()
    listRowsMock.mockImplementation(({ data }: { data: { search?: string } }) =>
      data.search ? new Promise(() => {}) : Promise.resolve([sabun]),
    )
  })

  afterEach(cleanup)

  it('keeps the rows on screen, with quantities locked, while a search loads', async () => {
    const panel = renderPanel()
    await screen.findAllByRole('spinbutton', { name: 'Quantity SABUN pcs' })

    panel.setFilters({ ...NO_FILTER, q: 'zz' })

    await waitFor(() => expect(sabunQty().disabled).toBe(true))
    expect(screen.queryAllByText('8991001000002').length).toBeGreaterThanOrEqual(1)
  })

  it('fills every match, including rows not in the table, then clears', async () => {
    printableMock.mockResolvedValue({ total: 2, rows: [sabun, sampo] })
    renderPanel()
    await screen.findAllByRole('spinbutton', { name: 'Quantity SABUN pcs' })

    fireEvent.change(screen.getByLabelText('Labels per item'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Fill quantity' }))

    expect(await screen.findByText('Total labels: 6 (1 A4 pages, 24 labels/page)')).toBeTruthy()
    expect(sabunQty().value).toBe('3')

    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }))
    expect(screen.getByText('Total labels: 0 (0 A4 pages, 24 labels/page)')).toBeTruthy()
  })

  it('fills with the search text even before Enter, and applies it to the table', async () => {
    printableMock.mockResolvedValue({ total: 1, rows: [sabun] })
    const onFiltersChange = vi.fn()
    renderPanel(onFiltersChange)
    await screen.findAllByRole('spinbutton', { name: 'Quantity SABUN pcs' })

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' sab ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Fill quantity' }))

    expect(await screen.findByText('Total labels: 1 (1 A4 pages, 24 labels/page)')).toBeTruthy()
    expect(printableMock).toHaveBeenCalledWith({ data: { outletId: 'o1', search: 'sab' } })
    expect(onFiltersChange).toHaveBeenCalledWith({ q: 'sab' })
  })

  it('locks "clear all" while a fill is running, so the result cannot undo it', async () => {
    printableMock.mockReturnValue(new Promise(() => {}))
    renderPanel()
    await screen.findAllByRole('spinbutton', { name: 'Quantity SABUN pcs' })

    fireEvent.click(screen.getByRole('button', { name: 'Fill quantity' }))

    await vi.waitFor(() =>
      expect((screen.getByRole('button', { name: 'Clear all' }) as HTMLButtonElement).disabled).toBe(true),
    )
  })

  it('fills nothing and shows the needed total when the match is over the limit', async () => {
    printableMock.mockResolvedValue({ total: 5000, rows: [] })
    renderPanel()
    await screen.findAllByRole('spinbutton', { name: 'Quantity SABUN pcs' })

    fireEvent.click(screen.getByRole('button', { name: 'Fill quantity' }))

    expect(await screen.findByText(/Needs 5000 labels, at most 2400/)).toBeTruthy()
    expect(screen.getByText('Total labels: 0 (0 A4 pages, 24 labels/page)')).toBeTruthy()
    expect(sabunQty().value).toBe('0')
  })
})
