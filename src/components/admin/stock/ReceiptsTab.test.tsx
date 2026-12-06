// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { ReceiptsTab } from './ReceiptsTab'

const OUTLET_A = { id: 'o-a', code: 'OUT01', name: 'Outlet A' }

const { optionsMock, receiptsMock, lookupMock } = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  receiptsMock: vi.fn(async () => [] as unknown[]),
  lookupMock: vi.fn(async (_arg?: unknown) => null as unknown),
}))

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))
vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listGrFn: receiptsMock,
  listSuppliersFn: async () => [],
  listSkuOptionsFn: async () => [
    { skuId: 'sku-1', skuCode: 'SUSU', productName: 'Susu UHT', productType: 'RETAIL' as const, baseUomId: 'u-pcs', baseUomCode: 'pcs' },
    { skuId: 'sku-menu', skuCode: 'NASI', productName: 'Nasi Goreng', productType: 'MENU_FNB' as const, baseUomId: 'u-pcs', baseUomCode: 'pcs' },
  ],
  lookupStockBarcodeFn: lookupMock,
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

  it('fills the scanned unit and counts repeated scans', async () => {
    lookupMock.mockResolvedValue({ skuId: 'sku-1', uomId: 'u-dus', uomCode: 'dus', isBase: false })
    renderTab()
    await screen.findAllByText('GR-2')

    const scan = screen.getByLabelText('Scan or type a barcode')
    fireEvent.change(scan, { target: { value: '8991001000002' } })
    fireEvent.keyDown(scan, { key: 'Enter' })

    expect(await screen.findByText('Unit: dus')).toBeTruthy()
    expect((screen.getByLabelText('Qty') as HTMLInputElement).value).toBe('1')

    fireEvent.change(scan, { target: { value: '8991001000002' } })
    fireEvent.keyDown(scan, { key: 'Enter' })

    await vi.waitFor(() => {
      expect((screen.getByLabelText('Qty') as HTMLInputElement).value).toBe('2')
    })
  })

  it('shows an inline message for an unknown barcode', async () => {
    lookupMock.mockResolvedValue(null)
    renderTab()
    await screen.findAllByText('GR-2')

    const scan = screen.getByLabelText('Scan or type a barcode')
    fireEvent.change(scan, { target: { value: '8999999999999' } })
    fireEvent.keyDown(scan, { key: 'Enter' })

    expect((await screen.findByRole('alert')).textContent).toContain('Unknown barcode')
  })

  it('hides MENU_FNB SKUs from picker and rejects MENU_FNB barcode scan as not in list', async () => {
    const user = userEvent.setup()
    lookupMock.mockResolvedValue({ skuId: 'sku-menu', uomId: 'u-pcs', uomCode: 'pcs', isBase: true })
    renderTab()
    await screen.findAllByText('GR-2')

    await user.click(screen.getByRole('combobox', { name: 'Item' }))
    expect(await screen.findByRole('option', { name: /Susu UHT/ })).toBeTruthy()
    expect(screen.queryByRole('option', { name: /Nasi Goreng/ })).toBeNull()
    await user.keyboard('{Escape}')

    const scan = screen.getByLabelText('Scan or type a barcode')
    fireEvent.change(scan, { target: { value: '899000111222' } })
    fireEvent.keyDown(scan, { key: 'Enter' })

    expect((await screen.findByRole('alert')).textContent).toContain('not in the picker')
  })
})
