// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { UnknownBarcodesPanel } from './UnknownBarcodesPanel'

const { listUnknownMock, listOutletsMock } = vi.hoisted(() => ({
  listUnknownMock: vi.fn(async (_input?: unknown) => [] as unknown[]),
  listOutletsMock: vi.fn(async () => [] as unknown[]),
}))

vi.mock('~/functions/catalog/catalog-read.fn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/functions/catalog/catalog-read.fn')>()
  return {
    ...actual,
    listUnknownBarcodesFn: (...args: Parameters<typeof actual.listUnknownBarcodesFn>) =>
      listUnknownMock(...args),
  }
})
vi.mock('~/functions/catalog/catalog-write.fn', () => ({
  unknownBarcodeActionFn: vi.fn(),
}))
vi.mock('~/functions/catalog/recipe.fn', () => ({
  listIngredientOptionsFn: async () => [],
}))
vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: listOutletsMock,
}))

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <UnknownBarcodesPanel tenantSlug="acme" />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

describe('UnknownBarcodesPanel', () => {
  beforeEach(async () => {
    listOutletsMock.mockResolvedValue([{ id: 'o1', code: 'OUTA', name: 'Outlet A' }])
    listUnknownMock.mockResolvedValue([
      {
        id: 'u1',
        outletId: 'o1',
        barcode: '8991001000002',
        scanCount: 4,
        firstSeenAt: '2026-12-03T08:00:00.000Z',
        lastSeenAt: '2026-12-03T09:00:00.000Z',
        status: 'OPEN',
      },
    ])
    await changeLocale('en-US')
  })

  afterEach(() => {
    cleanup()
  })

  it('renders unknown barcode rows with Register and Ignore actions and zero axe violations', async () => {
    const { container } = renderPanel()

    expect((await screen.findAllByText('8991001000002')).length).toBeGreaterThanOrEqual(1)
    expect((await screen.findAllByRole('button', { name: 'Register' })).length).toBeGreaterThanOrEqual(1)
    expect((await screen.findAllByRole('button', { name: 'Ignore' })).length).toBeGreaterThanOrEqual(1)

    const axeRes = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(axeRes.violations).toEqual([])
  })
})
