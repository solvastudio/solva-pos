// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { StocktakeFormPage } from './StocktakeFormPage'

const OUTLET_A = { id: 'o-a', code: 'OUT01', name: 'Outlet A' }

const { optionsMock, createStocktakeMock } = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  createStocktakeMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: { id: 'sto-1', docNo: 'STO-OUT01-1226-0001' },
  })),
}))

vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  createStocktakeFn: createStocktakeMock,
}))

async function renderPage(initialOutletId = '') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <StocktakeFormPage initialOutletId={initialOutletId} back={undefined} />
      </ToastProvider>
    </QueryClientProvider>,
    { url: '/acme/admin/stock/documents/stocktakes/new' },
  )
}

beforeEach(async () => {
  optionsMock.mockResolvedValue([OUTLET_A])
  createStocktakeMock.mockClear()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('StocktakeFormPage', () => {
  it('requires an outlet and shows a per-field error without calling createStocktakeFn', async () => {
    const user = userEvent.setup()
    await renderPage()

    await user.click(screen.getByRole('button', { name: 'Create stocktake (all SKUs)' }))
    expect(screen.getByText('Select outlet first.')).toBeTruthy()
    expect(createStocktakeMock).not.toHaveBeenCalled()
  })

  it('creates a stocktake and replaces URL to .../stocktakes/<id>/edit without showing the unsaved-changes dialog', async () => {
    const user = userEvent.setup()
    const { router } = await renderPage()

    await user.click(await screen.findByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await user.click(screen.getByRole('button', { name: 'Create stocktake (all SKUs)' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/stocktakes/sto-1/edit'),
    )
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})
