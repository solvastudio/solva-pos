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

const { listAdjMock, getAdjMock, previewMenuWasteMock, saveAdjMock, previewAdjMock, postAdjMock, cancelDocMock } =
  vi.hoisted(() => ({
    listAdjMock: vi.fn(async (_arg?: unknown) => ({ rows: [] as unknown[], total: 0 })),
    getAdjMock: vi.fn(async (_arg?: unknown) => null as unknown),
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
    cancelDocMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { docNo: 'DRAFT-ADJ' } })),
  }))

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))
vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: async () => [OUTLET_A],
}))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listAdjPageFn: listAdjMock,
  getAdjFn: getAdjMock,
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
      uoms: [{ uomId: UOM_ID, uomCode: 'pcs', factor: '1', isBase: true }],
    },
    {
      skuId: SKU_MENU,
      skuCode: 'KOPI',
      productName: 'Kopi Aren',
      productType: 'MENU_FNB' as const,
      baseUomId: UOM_ID,
      baseUomCode: 'pcs',
      taxable: true,
      uoms: [{ uomId: UOM_ID, uomCode: 'pcs', factor: '1', isBase: true }],
    },
  ],
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: cancelDocMock,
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
  listAdjMock.mockClear()
  listAdjMock.mockResolvedValue({ rows: [], total: 0 })
  getAdjMock.mockResolvedValue(null)
  previewMenuWasteMock.mockClear()
  saveAdjMock.mockClear()
  previewAdjMock.mockClear()
  postAdjMock.mockClear()
  cancelDocMock.mockClear()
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

    expect(screen.queryByRole('button', { name: 'Post' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await user.click(await screen.findByRole('button', { name: 'Post' }))
    await vi.waitFor(() => expect(previewAdjMock).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Post this stock adjustment?')).toBeTruthy()

    const dialogButtons = screen.getAllByRole('button', { name: 'Post' })
    await user.click(dialogButtons[dialogButtons.length - 1]!)
    await vi.waitFor(() => expect(postAdjMock).toHaveBeenCalledTimes(1))
  })

  it('cancels a saved ADJ draft and displays canceled detail read-only', async () => {
    const user = userEvent.setup()
    const draftRows = [
      {
        id: 'adj-draft',
        docNo: 'DRAFT-ADJ',
        status: 'DRAFT',
        outletId: OUTLET_A.id,
        businessDate: '2026-12-01',
        reason: 'RUSAK',
        lineCount: 1,
      },
      {
        id: 'adj-canc',
        docNo: 'DRAFT-ADJ-C',
        status: 'CANCELED',
        outletId: OUTLET_A.id,
        businessDate: '2026-12-01',
        reason: 'RUSAK',
        lineCount: 1,
      },
    ]
    listAdjMock.mockResolvedValue({ rows: draftRows, total: draftRows.length })
    getAdjMock.mockImplementation(async (arg?: unknown) => {
      const id = (arg as { data?: { id?: string } } | undefined)?.data?.id
      if (id === 'adj-draft') {
        return {
          id: 'adj-draft',
          docNo: 'DRAFT-ADJ',
          status: 'DRAFT',
          cancelReason: null,
          outletId: OUTLET_A.id,
          businessDate: '2026-12-01',
          reason: 'RUSAK',
          note: null,
          totalValueDelta: null,
          lines: [
            {
              id: 'l1',
              lineNo: 1,
              skuId: SKU_MILK,
              skuCode: 'SUSU',
              productName: 'Susu UHT',
              uomId: UOM_ID,
              uomCode: 'pcs',
              direction: 'OUT',
              qty: '2',
              qtyBase: '2',
              fromMenuSkuId: null,
              fromMenuPortions: null,
              valueDelta: null,
            },
          ],
        }
      }
      return {
        id: 'adj-canc',
        docNo: 'DRAFT-ADJ-C',
        status: 'CANCELED',
        cancelReason: 'expired draft',
        outletId: OUTLET_A.id,
        businessDate: '2026-12-01',
        reason: 'RUSAK',
        note: null,
        totalValueDelta: null,
        lines: [],
      }
    })

    renderTab('RETAIL')
    await screen.findAllByText('DRAFT-ADJ-C')

    await user.click(screen.getAllByRole('button', { name: 'DRAFT-ADJ-C' })[0]!)
    expect(await screen.findByText('Canceled: expired draft')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Close' }))

    await user.click(screen.getByRole('button', { name: 'New stock adjustment' }))
    expect(screen.queryByRole('button', { name: 'Cancel draft' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Back' }))

    await user.click(screen.getAllByRole('button', { name: 'DRAFT-ADJ' })[0]!)
    await user.click(await screen.findByRole('button', { name: 'Cancel draft' }))
    await user.type(await screen.findByLabelText('Reason for canceling'), 'miscounted')
    await user.click(screen.getAllByRole('button', { name: 'Cancel draft' }).at(-1)!)

    await vi.waitFor(() =>
      expect(cancelDocMock).toHaveBeenCalledWith({
        data: { kind: 'ADJ', id: 'adj-draft', reason: 'miscounted' },
      }),
    )
  })

  it('keeps the item of a draft line whose SKU was deactivated', async () => {
    const user = userEvent.setup()
    listAdjMock.mockResolvedValue({
      rows: [
        {
          id: 'adj-old',
          docNo: 'DRAFT-ADJ-OLD',
          status: 'DRAFT',
          outletId: OUTLET_A.id,
          businessDate: '2026-12-01',
          reason: 'RUSAK',
          lineCount: 1,
        },
      ],
      total: 1,
    })
    getAdjMock.mockResolvedValue({
      id: 'adj-old',
      docNo: 'DRAFT-ADJ-OLD',
      status: 'DRAFT',
      cancelReason: null,
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      reason: 'RUSAK',
      note: null,
      totalValueDelta: null,
      lines: [
        {
          id: 'l1',
          lineNo: 1,
          // Not in the active SKU options: the SKU was deactivated after the draft was saved.
          skuId: 'sku-retired',
          skuCode: 'OLD-MILK',
          productName: 'Retired Milk',
          uomId: UOM_ID,
          uomCode: 'pcs',
          direction: 'OUT',
          qty: '2',
          qtyBase: '2',
          fromMenuSkuId: null,
          fromMenuPortions: null,
          valueDelta: null,
        },
      ],
    })

    renderTab('RETAIL')
    await user.click((await screen.findAllByRole('button', { name: 'DRAFT-ADJ-OLD' }))[0]!)
    expect(await screen.findByText('OLD-MILK — Retired Milk')).toBeTruthy()
  })

  it('filters and paginates ADJ list', async () => {
    const user = userEvent.setup()
    const fifty = Array.from({ length: 50 }, (_, i) => ({
      id: `adj-${i}`,
      docNo: `ADJ-${i + 1}`,
      status: 'POSTED',
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      reason: 'RUSAK',
      lineCount: 1,
    }))
    listAdjMock.mockResolvedValue({ rows: fifty, total: 120 })
    renderTab('RETAIL')

    await screen.findByText('Showing 1–50 of 120')
    expect(listAdjMock).toHaveBeenCalledWith({
      data: expect.objectContaining({ dateFrom: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), dateTo: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), page: 1 }),
    })

    await user.click(screen.getByRole('button', { name: 'Next' }))
    await vi.waitFor(() => expect(listAdjMock).toHaveBeenLastCalledWith({ data: expect.objectContaining({ page: 2 }) }))

    await user.type(screen.getByLabelText('Search document no., invoice, or product'), 'kopi')
    await vi.waitFor(
      () => expect(listAdjMock).toHaveBeenLastCalledWith({ data: expect.objectContaining({ q: 'kopi', page: 1 }) }),
      // Debounce plus list re-render can pass the 1 s default when the whole suite runs in parallel.
      { timeout: 3000 },
    )

    await user.click(screen.getByRole('combobox', { name: 'Status' }))
    await user.click(await screen.findByRole('option', { name: 'Draft' }))
    await vi.waitFor(() =>
      expect(listAdjMock).toHaveBeenLastCalledWith({ data: expect.objectContaining({ status: 'DRAFT', page: 1 }) }),
    )
  })

  it('re-expands menu waste groups when copying a CANCELED adjustment', async () => {
    const user = userEvent.setup()
    listAdjMock.mockResolvedValue({
      rows: [
        {
          id: 'adj-c',
          docNo: 'ADJ-C',
          status: 'CANCELED',
          outletId: OUTLET_A.id,
          businessDate: '2026-12-01',
          reason: 'RUSAK',
          lineCount: 1,
        },
      ],
      total: 1,
    })
    getAdjMock.mockResolvedValue({
      id: 'adj-c',
      docNo: 'ADJ-C',
      status: 'CANCELED',
      cancelReason: 'salah',
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      reason: 'RUSAK',
      note: 'old note',
      totalValueDelta: null,
      lines: [
        {
          id: 'l1',
          lineNo: 1,
          skuId: SKU_MILK,
          skuCode: 'OLD-MILK',
          productName: 'Retired Milk',
          uomId: UOM_ID,
          uomCode: 'pcs',
          direction: 'OUT',
          qty: '300',
          qtyBase: '300',
          fromMenuSkuId: SKU_MENU,
          fromMenuPortions: '2',
          valueDelta: null,
        },
      ],
    })

    renderTab('BOTH')
    await screen.findAllByText('ADJ-C')

    await user.click(screen.getAllByRole('button', { name: 'ADJ-C' })[0]!)
    // The panel labels lines from the server detail, not from the active SKU list.
    expect((await screen.findAllByText('OLD-MILK — Retired Milk')).length).toBeGreaterThan(0)
    await user.click(await screen.findByRole('button', { name: 'Copy to new draft' }))

    await vi.waitFor(() =>
      expect(previewMenuWasteMock).toHaveBeenCalledWith({
        data: { menuSkuId: SKU_MENU, portions: '2' },
      }),
    )
    expect(await screen.findByText(/from Kopi Aren/)).toBeTruthy()
  })
})
