// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { StocktakeDetailView } from './StocktakeDetailView'

const OUTLET_A = { id: 'o-a', code: 'OUT01', name: 'Outlet A' }

const { optionsMock, getStocktakeMock, postStocktakeMock } = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  getStocktakeMock: vi.fn(async (_arg?: unknown) => null as unknown),
  postStocktakeMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { docNo: 'STO-1' } })),
}))

vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  getStocktakeFn: getStocktakeMock,
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: vi.fn(async () => ({ ok: true as const, data: { docNo: 'STO-1' } })),
  postStocktakeFn: postStocktakeMock,
}))

async function renderDetail(id: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <StocktakeDetailView id={id} back={undefined} />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  optionsMock.mockResolvedValue([OUTLET_A])
  getStocktakeMock.mockReset()
  postStocktakeMock.mockClear()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('StocktakeDetailView', () => {
  it('offers Cancel draft, Count link, and Post confirmation for a DRAFT stocktake', async () => {
    const user = userEvent.setup()
    getStocktakeMock.mockResolvedValue({
      id: 's-draft',
      docNo: 'STO-DRAFT',
      status: 'DRAFT',
      outletId: 'o-a',
      lines: [{ lineId: 'l1', skuId: 'sku-1', skuCode: 'SUSU', productName: 'Susu UHT', snapshotQty: '3', countedQty: '3', deltaQty: '0' }],
    })

    await renderDetail('s-draft')
    const countLink = await screen.findByRole('link', { name: 'Count' })
    expect(countLink.getAttribute('href')).toContain('/acme/admin/stock/documents/stocktakes/s-draft/edit')
    expect(screen.getByRole('button', { name: 'Cancel draft' })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Post' }))
    await screen.findByText('Post stocktake?')
    await user.click(screen.getByRole('button', { name: 'Post stocktake' }))
    await waitFor(() => expect(postStocktakeMock).toHaveBeenCalledWith({ data: { id: 's-draft' } }))
  })

  it('offers Copy link for CANCELED stocktake and no actions for POSTED', async () => {
    getStocktakeMock.mockResolvedValue({
      id: 's-canc',
      docNo: 'STO-C',
      status: 'CANCELED',
      outletId: 'o-a',
      lines: [],
    })
    await renderDetail('s-canc')
    const copyLink = await screen.findByRole('link', { name: 'Copy to new draft' })
    expect(copyLink.getAttribute('href')).toContain('/stocktakes/new?copyFrom=s-canc')

    cleanup()
    getStocktakeMock.mockResolvedValue({
      id: 's-post',
      docNo: 'STO-P',
      status: 'POSTED',
      outletId: 'o-a',
      lines: [],
    })
    await renderDetail('s-post')
    expect(await screen.findByText('Stocktake STO-P')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Copy to new draft' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Count' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Post' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cancel draft' })).toBeNull()
  })
})
