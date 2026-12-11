// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { StocktakeCountPage } from './StocktakeCountPage'

const { cancelDocMock, saveCountsMock } = vi.hoisted(() => ({
  cancelDocMock: vi.fn(async () => ({ ok: true as const, data: { docNo: 'STO-DRAFT' } })),
  saveCountsMock: vi.fn(async () => ({ ok: true as const, data: { id: 's-draft' } })),
}))

vi.mock('~/functions/inventory/stock-read.fn', () => ({
  getStocktakeFn: async () => ({
    id: 's-draft',
    docNo: 'STO-DRAFT',
    status: 'DRAFT',
    outletId: 'o-a',
    lines: [{ lineId: 'l-menu', skuId: 'sku-menu', skuCode: 'NASI', productName: 'Nasi Goreng', snapshotQty: '3', countedQty: null }],
  }),
  lookupStockBarcodeFn: vi.fn(),
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: cancelDocMock,
  saveStocktakeCountsFn: saveCountsMock,
}))

async function renderCountPage(withLeaveLink = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <>
          {withLeaveLink ? <TenantPathLink path="/admin/catalog">Leave</TenantPathLink> : null}
          <StocktakeCountPage id="s-draft" back={undefined} />
        </>
      </ToastProvider>
    </QueryClientProvider>,
    { url: '/acme/admin/stock/documents/stocktakes/s-draft/edit' },
  )
}

beforeEach(async () => {
  cancelDocMock.mockClear()
  saveCountsMock.mockClear()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('StocktakeCountPage', () => {
  it('keeps MENU_FNB SKUs available in Stocktake count page so zeroing legacy stock works', async () => {
    await renderCountPage()
    expect(await screen.findByLabelText(/NASI —/)).toBeTruthy()
  })

  it('requires a reason to cancel the draft and navigates to the stocktakes list', async () => {
    const user = userEvent.setup()
    const { router } = await renderCountPage()

    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
    await user.click(await screen.findByRole('button', { name: 'Cancel draft' }))

    const reasonInput = await screen.findByLabelText('Reason for canceling')
    const confirmBtn = screen.getAllByRole('button', { name: 'Cancel draft' }).at(-1)!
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
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/stocktakes'),
    )
  })

  it('blocks leaving with unsaved counts and lets Save counts clear the dirty state', async () => {
    const user = userEvent.setup()
    const { router } = await renderCountPage(true)
    const countInput = await screen.findByLabelText(/NASI —/)

    await user.type(countInput, '2')
    await user.click(screen.getByRole('link', { name: 'Leave' }))
    expect(await screen.findByRole('alertdialog')).toBeTruthy()
    expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/stocktakes/s-draft/edit')

    await user.click(screen.getByRole('button', { name: 'Stay on this page' }))
    await user.click(screen.getByRole('button', { name: 'Save counts' }))
    await waitFor(() => expect(saveCountsMock).toHaveBeenCalledTimes(1))

    await user.click(screen.getByRole('link', { name: 'Leave' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/acme/admin/catalog'))
  })
})
