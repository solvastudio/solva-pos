// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import type { BusinessType } from '~/modules/identity/shared'
import { StockAdjustmentsTab } from './StockAdjustmentsTab'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const SKU_MILK = '00000000-0000-4000-8000-000000000001'
const SKU_MENU = '00000000-0000-4000-8000-000000000003'
const UOM_ID = '00000000-0000-4000-8000-000000000011'

const { listAdjMock, previewMenuWasteMock, saveAdjMock, previewAdjMock, postAdjMock } = vi.hoisted(() => ({
  listAdjMock: vi.fn(async () => [] as unknown[]),
  previewMenuWasteMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: [{ skuId: '00000000-0000-4000-8000-000000000001', uomId: '00000000-0000-4000-8000-000000000011', uomCode: 'pcs', qty: '300' }],
  })),
  saveAdjMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'adj-1', docNo: 'DRAFT-1' } })),
  previewAdjMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: {
      id: 'adj-1',
      docNo: 'DRAFT-1',
      totalValueDelta: -3300,
      lines: [{ lineId: 'adjl-1', lineNo: 1, valueDelta: -3300 }],
      applied: false,
    },
  })),
  postAdjMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: {
      id: 'adj-1',
      docNo: 'ADJ-OUT01-1226-0001',
      totalValueDelta: -3300,
      lines: [{ lineId: 'adjl-1', lineNo: 1, valueDelta: -3300 }],
      applied: true,
    },
  })),
}))

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))
vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: async () => [OUTLET_A],
}))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listAdjFn: listAdjMock,
  getAdjFn: vi.fn(async () => null),
  lookupStockBarcodeFn: vi.fn(async () => null),
  listSkuOptionsFn: async () => [
    {
      skuId: SKU_MILK,
      skuCode: 'SUSU',
      productName: 'Susu UHT',
      productType: 'RETAIL' as const,
      baseUomId: UOM_ID,
      baseUomCode: 'pcs',
      taxable: true,
    },
    {
      skuId: SKU_MENU,
      skuCode: 'KOPI',
      productName: 'Kopi Aren',
      productType: 'MENU_FNB' as const,
      baseUomId: UOM_ID,
      baseUomCode: 'pcs',
      taxable: true,
    },
  ],
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  saveAdjDraftFn: saveAdjMock,
  previewAdjFn: previewAdjMock,
  postAdjFn: postAdjMock,
  previewMenuWasteFn: previewMenuWasteMock,
}))

function renderTab(businessType: BusinessType = 'BOTH') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <StockAdjustmentsTab canViewCost={true} businessType={businessType} />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  listAdjMock.mockResolvedValue([])
  previewMenuWasteMock.mockClear()
  saveAdjMock.mockClear()
  previewAdjMock.mockClear()
  postAdjMock.mockClear()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('StockAdjustmentsTab', () => {
  it('toggles direction segmented only for LAINNYA and hides Discard menu item on RETAIL tenants', async () => {
    const user = userEvent.setup()
    renderTab('RETAIL')
    await user.click(await screen.findByRole('button', { name: 'New stock adjustment' }))

    expect(screen.queryByRole('button', { name: 'Discard menu item' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'In' })).toBeNull()

    await user.click(screen.getByRole('combobox', { name: 'Reason' }))
    await user.click(await screen.findByRole('option', { name: 'Other' }))
    expect(screen.getByRole('radio', { name: 'In' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Out' })).toBeTruthy()
  })

  it('adds ingredients from menu waste dialog and posts via preview', async () => {
    const user = userEvent.setup()
    renderTab('BOTH')
    await user.click(await screen.findByRole('button', { name: 'New stock adjustment' }))

    await user.click(screen.getByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))

    await user.click(screen.getByRole('button', { name: 'Discard menu item' }))
    fireEvent.change(screen.getByLabelText('Portions'), { target: { value: '2' } })
    await user.click(screen.getByRole('button', { name: 'Add ingredients' }))

    await vi.waitFor(() => expect(previewMenuWasteMock).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/from Kopi Aren/)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Post' }))
    await vi.waitFor(() => expect(previewAdjMock).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Post this stock adjustment?')).toBeTruthy()

    const dialogButtons = screen.getAllByRole('button', { name: 'Post' })
    await user.click(dialogButtons[dialogButtons.length - 1]!)
    await vi.waitFor(() => expect(postAdjMock).toHaveBeenCalledTimes(1))
  })
})
