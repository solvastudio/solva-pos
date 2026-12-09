// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { stockDocListSearchSchema } from '~/lib/filters/stock-docs'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { GraListPage } from './GraListPage'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const GR_ID = '00000000-0000-4000-8000-000000000101'

const { listGraMock } = vi.hoisted(() => ({
  listGraMock: vi.fn(async (_arg?: unknown) => ({
    rows: [] as unknown[],
    total: 0,
    window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
  })),
}))

vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: async () => [OUTLET_A],
}))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listGraPageFn: listGraMock,
  listSuppliersFn: async () => [],
}))

const SEARCH = stockDocListSearchSchema.parse({})

async function renderPage(
  canViewCost = true,
  search = SEARCH,
  onSearchChange = vi.fn(),
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = await renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <GraListPage search={search} canViewCost={canViewCost} onSearchChange={onSearchChange} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { ...view, onSearchChange }
}

beforeEach(async () => {
  const defaultRows = [
    {
      id: 'gra-posted',
      docNo: 'GRA-OUT01-1226-0001',
      status: 'POSTED',
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      goodsReceiptId: GR_ID,
      grDocNo: 'GR-OUT01-1226-0003',
      reason: 'BIAYA_SUSULAN',
      totalCostDelta: 10000,
    },
  ]
  listGraMock.mockClear()
  listGraMock.mockResolvedValue({
    rows: defaultRows,
    total: defaultRows.length,
    window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
  })
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('GraListPage', () => {
  it('shows reference GR and reason, and hides Total cost change column without canViewCost', async () => {
    await renderPage(false)
    expect((await screen.findAllByText('GR-OUT01-1226-0003')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Late charge').length).toBeGreaterThan(0)
    expect(screen.queryByText('Total cost change')).toBeNull()

    cleanup()
    await renderPage(true)
    expect((await screen.findAllByText('GR-OUT01-1226-0003')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Total cost change').length).toBeGreaterThan(0)
  })

  it('links DRAFT docNo to edit, POSTED docNo to detail, and New GR adjustment to new', async () => {
    listGraMock.mockResolvedValue({
      rows: [
        {
          id: 'gra-draft',
          docNo: 'DRAFT-GRA-1',
          status: 'DRAFT',
          outletId: OUTLET_A.id,
          businessDate: '2026-12-01',
          goodsReceiptId: GR_ID,
          grDocNo: 'GR-OUT01-1226-0003',
          reason: 'BIAYA_SUSULAN',
          totalCostDelta: 0,
        },
        {
          id: 'gra-posted',
          docNo: 'GRA-OUT01-1226-0001',
          status: 'POSTED',
          outletId: OUTLET_A.id,
          businessDate: '2026-12-01',
          goodsReceiptId: GR_ID,
          grDocNo: 'GR-OUT01-1226-0003',
          reason: 'BIAYA_SUSULAN',
          totalCostDelta: 10000,
        },
      ],
      total: 2,
      window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: false },
    })

    await renderPage(true)
    const draftLink = (await screen.findAllByRole('link', { name: 'DRAFT-GRA-1' }))[0] as HTMLAnchorElement
    const postedLink = screen.getAllByRole('link', { name: 'GRA-OUT01-1226-0001' })[0] as HTMLAnchorElement
    const newLink = screen.getByRole('link', { name: 'New GR adjustment' }) as HTMLAnchorElement

    expect(draftLink.getAttribute('href')).toContain('/acme/admin/stock/documents/gr-adjustments/gra-draft/edit')
    expect(postedLink.getAttribute('href')).toContain('/acme/admin/stock/documents/gr-adjustments/gra-posted')
    expect(postedLink.getAttribute('href')).not.toContain('/edit')
    expect(newLink.getAttribute('href')).toContain('/acme/admin/stock/documents/gr-adjustments/new')
  })

  it('updates status filter, paginates, and queries server without dates by default', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ({
      id: `gra-${i}`,
      docNo: `GRA-${i + 1}`,
      status: 'POSTED',
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      goodsReceiptId: GR_ID,
      grDocNo: 'GR-OUT01-1226-0003',
      reason: 'BIAYA_SUSULAN',
      totalCostDelta: 0,
    }))
    listGraMock.mockResolvedValue({
      rows: fifty,
      total: 120,
      window: { dateFrom: '2026-11-10', dateTo: '2026-12-09', defaulted: true },
    })
    const { onSearchChange } = await renderPage(true)
    await screen.findByText('Showing 1–50 of 120')
    expect(listGraMock).toHaveBeenLastCalledWith({ data: { page: 1 } })

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(onSearchChange).toHaveBeenCalledWith({ page: 2 })

    await user.click(screen.getByRole('combobox', { name: 'Status' }))
    await user.click(await screen.findByRole('option', { name: 'Canceled' }))
    expect(onSearchChange).toHaveBeenCalledWith({ status: 'CANCELED' })
  })
})
