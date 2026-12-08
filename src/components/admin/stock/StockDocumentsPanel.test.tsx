// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { StockDocumentsPanel } from './StockDocumentsPanel'

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))
vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: async () => [],
}))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listGrFn: async () => [],
  listGraFn: async () => [],
  listGrrFn: async () => [],
  listAdjFn: async () => [],
  listTransfersFn: async () => [],
  listTransferDestinationsFn: async () => [],
  listStocktakesFn: async () => [],
  listSuppliersFn: async () => [],
  listSkuOptionsFn: async () => [],
}))

function renderPanel(props: { canManage: boolean; canCostAdjust: boolean; canStockAdjust?: boolean }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <StockDocumentsPanel
          canManage={props.canManage}
          canManageSuppliers={props.canManage}
          canCostAdjust={props.canCostAdjust}
          canStockAdjust={props.canStockAdjust ?? false}
          canViewCost={true}
        />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('StockDocumentsPanel tabs by permission', () => {
  it('shows only GR adjustments and Purchase returns when only canCostAdjust is true', () => {
    renderPanel({ canManage: false, canCostAdjust: true })
    expect(screen.getByRole('tab', { name: 'GR adjustments' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Purchase returns' })).toBeTruthy()
    expect(screen.queryByRole('tab', { name: 'Goods receipt' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Transfers' })).toBeNull()
  })

  it('hides GR adjustments and Purchase returns when only canManage is true', () => {
    renderPanel({ canManage: true, canCostAdjust: false })
    expect(screen.getByRole('tab', { name: 'Goods receipt' })).toBeTruthy()
    expect(screen.queryByRole('tab', { name: 'GR adjustments' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Purchase returns' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Stock adjustments' })).toBeNull()
  })

  it('shows Stock adjustments when canStockAdjust is true', () => {
    renderPanel({ canManage: false, canCostAdjust: false, canStockAdjust: true })
    expect(screen.getByRole('tab', { name: 'Stock adjustments' })).toBeTruthy()
  })
})
