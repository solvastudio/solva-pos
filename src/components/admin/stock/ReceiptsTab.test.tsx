// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { ReceiptsTab } from './ReceiptsTab'

const OUTLET_A = { id: 'o-a', code: 'OUT01', name: 'Outlet A' }

const { optionsMock, receiptsMock } = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  receiptsMock: vi.fn(async () => [] as unknown[]),
}))

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))
vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listGrFn: receiptsMock,
  listSuppliersFn: async () => [],
  listSkuOptionsFn: async () => [],
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  postGrFn: vi.fn(),
  reverseGrFn: vi.fn(),
  saveGrDraftFn: vi.fn(),
}))

function renderTab() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ReceiptsTab />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  optionsMock.mockResolvedValue([OUTLET_A])
  receiptsMock.mockResolvedValue([
    { id: 'g1', docNo: 'GR-1', status: 'POSTED', docType: 'RECEIPT', outletId: 'o-a', businessDate: '2026-11-20', totalValue: 1000 },
    { id: 'g2', docNo: 'GR-2', status: 'POSTED', docType: 'RECEIPT', outletId: 'o-gone', businessDate: '2026-11-20', totalValue: 2000 },
  ])
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('ReceiptsTab', () => {
  it('names the outlet of each receipt and shows a neutral label for an unknown outlet instead of the raw id', async () => {
    renderTab()

    // The list is rendered once per layout (table and cards), so texts appear more than once.
    expect((await screen.findAllByText('GR-2')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Outlet A').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Other outlet').length).toBeGreaterThan(0)
    expect(screen.queryByText(/o-gone/)).toBeNull()
  })
})
