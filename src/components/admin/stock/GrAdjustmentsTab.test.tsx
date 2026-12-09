// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { GrAdjustmentsTab } from './GrAdjustmentsTab'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const GR_ID = '00000000-0000-4000-8000-000000000101'
const SKU_1 = '00000000-0000-4000-8000-000000000001'
const SKU_2 = '00000000-0000-4000-8000-000000000002'
const UOM_ID = '00000000-0000-4000-8000-000000000011'

const {
  listGraMock,
  getGraMock,
  listGrMock,
  getGrMock,
  netStatesMock,
  saveGraMock,
  previewGraMock,
  postGraMock,
  cancelDocMock,
} = vi.hoisted(() => ({
  listGraMock: vi.fn(async (_arg?: unknown) => ({ rows: [] as unknown[], total: 0 })),
  getGraMock: vi.fn(async (_arg?: unknown) => null as unknown),
  listGrMock: vi.fn(async () => [] as unknown[]),
  getGrMock: vi.fn(async () => null as unknown),
  netStatesMock: vi.fn(async () => [] as unknown[]),
  saveGraMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'gra-1', docNo: 'DRAFT-1' } })),
  previewGraMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: {
      id: 'gra-1',
      docNo: 'DRAFT-1',
      totalCostDelta: 10000,
      totalPpnDelta: 0,
      lines: [{ lineId: 'gral-1', lineNo: 1, costDelta: 10000, stockValueDelta: 6000, cogsDelta: 4000 }],
      applied: false,
    },
  })),
  postGraMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: {
      id: 'gra-1',
      docNo: 'GRA-OUT01-1226-0001',
      totalCostDelta: 10000,
      totalPpnDelta: 0,
      lines: [{ lineId: 'gral-1', lineNo: 1, costDelta: 10000, stockValueDelta: 6000, cogsDelta: 4000 }],
      applied: true,
    },
  })),
  cancelDocMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { docNo: 'DRAFT-GRA' } })),
}))

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))
vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: async () => [OUTLET_A],
}))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listGraPageFn: listGraMock,
  getGraFn: getGraMock,
  listSuppliersFn: async () => [],
  listGrFn: listGrMock,
  getGrFn: getGrMock,
  listGrLineNetStatesFn: netStatesMock,
  listSkuOptionsFn: async () => [
    {
      skuId: SKU_1,
      skuCode: 'SUSU',
      productName: 'Susu UHT',
      productType: 'RETAIL' as const,
      baseUomId: UOM_ID,
      baseUomCode: 'pcs',
      taxable: true,
      uoms: [{ uomId: UOM_ID, uomCode: 'pcs', factor: '1', isBase: true }],
    },
    {
      skuId: SKU_2,
      skuCode: 'BONUS',
      productName: 'Bonus Item',
      productType: 'RETAIL' as const,
      baseUomId: UOM_ID,
      baseUomCode: 'pcs',
      taxable: true,
      uoms: [{ uomId: UOM_ID, uomCode: 'pcs', factor: '1', isBase: true }],
    },
  ],
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: cancelDocMock,
  saveGraDraftFn: saveGraMock,
  previewGraFn: previewGraMock,
  postGraFn: postGraMock,
}))

function renderTab(canViewCost = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <GrAdjustmentsTab
          canViewCost={canViewCost}
          prefillGoodsReceiptId={null}
          onPrefillConsumed={() => {}}
        />
      </ToastProvider>
    </QueryClientProvider>,
  )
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
  listGraMock.mockResolvedValue({ rows: defaultRows, total: defaultRows.length })
  listGrMock.mockResolvedValue([
    {
      id: GR_ID,
      docNo: 'GR-OUT01-1226-0003',
      status: 'POSTED',
      outletId: OUTLET_A.id,
      businessDate: '2026-11-28',
      supplierId: 'sup-1',
      supplierRef: 'FAK-003',
      noInvoiceReason: null,
      invoiceTotal: 100000,
      totalValue: 100000,
    },
  ])
  getGrMock.mockResolvedValue({ isPkp: false, supplierIsPkp: true })
  netStatesMock.mockResolvedValue([
    {
      grLineId: 'grl-1',
      lineNo: 1,
      skuId: SKU_1,
      skuCode: 'SUSU',
      productName: 'Susu UHT',
      uomId: UOM_ID,
      conversionFactor: '1',
      taxable: true,
      qty: '10',
      qtyBonus: '0',
      qtyBase: '10',
      netQtyBase: '10',
      netCostValue: 100000,
      netPpn: 11000,
    },
    {
      grLineId: 'grl-2',
      lineNo: 2,
      skuId: SKU_2,
      skuCode: 'BONUS',
      productName: 'Bonus Item',
      uomId: UOM_ID,
      conversionFactor: '1',
      taxable: true,
      qty: '0',
      qtyBonus: '2',
      qtyBase: '0',
      netQtyBase: '2',
      netCostValue: 0,
      netPpn: 0,
    },
  ])
  saveGraMock.mockClear()
  previewGraMock.mockClear()
  postGraMock.mockClear()
  cancelDocMock.mockClear()
  getGraMock.mockResolvedValue(null)
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('GrAdjustmentsTab', () => {
  it('shows reference GR and reason, and hides Total cost change column without canViewCost', async () => {
    renderTab(false)
    expect((await screen.findAllByText('GR-OUT01-1226-0003')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Late charge').length).toBeGreaterThan(0)
    expect(screen.queryByText('Total cost change')).toBeNull()

    cleanup()
    renderTab(true)
    expect((await screen.findAllByText('GR-OUT01-1226-0003')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Total cost change').length).toBeGreaterThan(0)
  })

  it('loads GR lines on selection and saves REBATE draft with negative valueDelta', async () => {
    const user = userEvent.setup()
    renderTab(true)
    await screen.findAllByText('GR-OUT01-1226-0003')

    await user.click(screen.getByRole('button', { name: 'New GR adjustment' }))
    await user.click(screen.getByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0003/ }))

    expect(await screen.findByText(/SUSU — Susu UHT/)).toBeTruthy()

    await user.click(screen.getByRole('combobox', { name: 'Reason' }))
    await user.click(await screen.findByRole('option', { name: 'Rebate' }))

    const amountInput = screen.getByLabelText('Δ Amount SUSU — Susu UHT')
    fireEvent.change(amountInput, { target: { value: '5000' } })
    fireEvent.blur(amountInput)

    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await vi.waitFor(() => expect(saveGraMock).toHaveBeenCalledTimes(1))

    const sent = (saveGraMock.mock.calls[0]![0] as { data: { lines: Array<{ valueDelta: number }> } }).data
    expect(sent.lines[0]?.valueDelta).toBe(-5000)
  })

  it('shows Qty mode when Δ Qty is entered and disables Fixed unit price if paid qtyBase is 0', async () => {
    const user = userEvent.setup()
    renderTab(true)
    await screen.findAllByText('GR-OUT01-1226-0003')

    await user.click(screen.getByRole('button', { name: 'New GR adjustment' }))
    await user.click(screen.getByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0003/ }))
    await screen.findByText(/BONUS — Bonus Item/)

    await user.click(screen.getByRole('combobox', { name: 'Reason' }))
    await user.click(await screen.findByRole('option', { name: 'Quantity correction' }))

    const qtyInputs = screen.getAllByLabelText('Δ Qty')
    fireEvent.change(qtyInputs[1]!, { target: { value: '2' } })

    expect(screen.getByText('Qty mode')).toBeTruthy()
    const fixedUnitRadio = screen.getByRole('radio', { name: 'Fixed unit price' }) as HTMLButtonElement
    expect(fixedUnitRadio.disabled).toBe(true)
  })

  it('previews stock and COGS split on Post and calls postGraFn on confirmation', async () => {
    const user = userEvent.setup()
    renderTab(true)
    await screen.findAllByText('GR-OUT01-1226-0003')

    await user.click(screen.getByRole('button', { name: 'New GR adjustment' }))
    await user.click(screen.getByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0003/ }))
    await screen.findByText(/SUSU — Susu UHT/)

    const amountInput = screen.getByLabelText('Δ Amount SUSU — Susu UHT')
    fireEvent.change(amountInput, { target: { value: '10000' } })
    fireEvent.blur(amountInput)

    // A new document must be saved as a draft before Post appears.
    expect(screen.queryByRole('button', { name: 'Post' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await user.click(await screen.findByRole('button', { name: 'Post' }))
    await vi.waitFor(() => expect(previewGraMock).toHaveBeenCalledTimes(1))

    expect(await screen.findByText('Post this GR adjustment?')).toBeTruthy()
    expect(screen.getByText('To stock value')).toBeTruthy()
    expect(screen.getByText('COGS adjustment')).toBeTruthy()

    const dialogButtons = screen.getAllByRole('button', { name: 'Post' })
    await user.click(dialogButtons[dialogButtons.length - 1]!)
    await vi.waitFor(() => expect(postGraMock).toHaveBeenCalledTimes(1))
  })

  it('cancels a saved GRA draft and displays canceled detail read-only', async () => {
    const user = userEvent.setup()
    const draftRows = [
      {
        id: 'gra-draft',
        docNo: 'DRAFT-GRA',
        status: 'DRAFT',
        outletId: OUTLET_A.id,
        businessDate: '2026-12-01',
        goodsReceiptId: GR_ID,
        grDocNo: 'GR-OUT01-1226-0003',
        reason: 'BIAYA_SUSULAN',
        totalCostDelta: 0,
      },
      {
        id: 'gra-canc',
        docNo: 'DRAFT-GRA-C',
        status: 'CANCELED',
        outletId: OUTLET_A.id,
        businessDate: '2026-12-01',
        goodsReceiptId: GR_ID,
        grDocNo: 'GR-OUT01-1226-0003',
        reason: 'BIAYA_SUSULAN',
        totalCostDelta: 0,
      },
    ]
    listGraMock.mockResolvedValue({ rows: draftRows, total: draftRows.length })
    getGraMock.mockImplementation(async (arg?: unknown) => {
      const id = (arg as { data?: { id?: string } } | undefined)?.data?.id
      if (id === 'gra-draft') {
        return {
          id: 'gra-draft',
          docNo: 'DRAFT-GRA',
          status: 'DRAFT',
          cancelReason: null,
          outletId: OUTLET_A.id,
          businessDate: '2026-12-01',
          goodsReceiptId: GR_ID,
          grDocNo: 'GR-OUT01-1226-0003',
          reason: 'BIAYA_SUSULAN',
          isPkp: false,
          note: null,
          totalCostDelta: 0,
          totalPpnDelta: 0,
          lines: [
            {
              id: 'l1',
              lineNo: 1,
              grLineId: 'grl-1',
              skuId: SKU_1,
              skuCode: 'SUSU',
              productName: 'Susu UHT',
              uomId: UOM_ID,
              qtyDelta: '0',
              qtyBonusDelta: '0',
              qtyMode: null,
              valueDelta: 1000,
              ppnDelta: 0,
              costDelta: null,
              stockValueDelta: null,
              cogsDelta: null,
            },
          ],
        }
      }
      return {
        id: 'gra-canc',
        docNo: 'DRAFT-GRA-C',
        status: 'CANCELED',
        cancelReason: 'wrong amount',
        outletId: OUTLET_A.id,
        businessDate: '2026-12-01',
        goodsReceiptId: GR_ID,
        grDocNo: 'GR-OUT01-1226-0003',
        reason: 'BIAYA_SUSULAN',
        isPkp: false,
        note: null,
        totalCostDelta: 0,
        totalPpnDelta: 0,
        lines: [],
      }
    })

    renderTab(true)
    await screen.findAllByText('DRAFT-GRA-C')

    await user.click(screen.getAllByRole('button', { name: 'DRAFT-GRA-C' })[0]!)
    expect(await screen.findByText('Canceled: wrong amount')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Close' }))

    await user.click(screen.getByRole('button', { name: 'New GR adjustment' }))
    expect(screen.queryByRole('button', { name: 'Cancel draft' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Back' }))

    await user.click(screen.getAllByRole('button', { name: 'DRAFT-GRA' })[0]!)
    await user.click(await screen.findByRole('button', { name: 'Cancel draft' }))
    await user.type(await screen.findByLabelText('Reason for canceling'), 'need recount')
    await user.click(screen.getAllByRole('button', { name: 'Cancel draft' }).at(-1)!)

    await vi.waitFor(() =>
      expect(cancelDocMock).toHaveBeenCalledWith({
        data: { kind: 'GRA', id: 'gra-draft', reason: 'need recount' },
      }),
    )
  })

  it('filters and paginates GRA list', async () => {
    const user = userEvent.setup()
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
    listGraMock.mockResolvedValue({ rows: fifty, total: 120 })
    renderTab(true)

    await screen.findByText('Showing 1–50 of 120')
    expect(listGraMock).toHaveBeenCalledWith({
      data: expect.objectContaining({ dateFrom: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), dateTo: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), page: 1 }),
    })

    await user.click(screen.getByRole('button', { name: 'Next' }))
    await vi.waitFor(() => expect(listGraMock).toHaveBeenLastCalledWith({ data: expect.objectContaining({ page: 2 }) }))

    await user.type(screen.getByLabelText('Search document no., invoice, or product'), 'susulan')
    await vi.waitFor(
      () => expect(listGraMock).toHaveBeenLastCalledWith({ data: expect.objectContaining({ q: 'susulan', page: 1 }) }),
      // Debounce plus list re-render can pass the 1 s default when the whole suite runs in parallel.
      { timeout: 3000 },
    )

    await user.click(screen.getByRole('combobox', { name: 'Status' }))
    await user.click(await screen.findByRole('option', { name: 'Canceled' }))
    await vi.waitFor(() =>
      expect(listGraMock).toHaveBeenLastCalledWith({ data: expect.objectContaining({ status: 'CANCELED', page: 1 }) }),
    )
  })

  it('shows Copy button on CANCELED GRA but not on POSTED GRA', async () => {
    const user = userEvent.setup()
    listGraMock.mockResolvedValue({
      rows: [
        {
          id: 'gra-posted',
          docNo: 'GRA-P',
          status: 'POSTED',
          outletId: OUTLET_A.id,
          businessDate: '2026-12-01',
          goodsReceiptId: GR_ID,
          grDocNo: 'GR-OUT01-1226-0003',
          reason: 'BIAYA_SUSULAN',
          totalCostDelta: 0,
        },
        {
          id: 'gra-canc',
          docNo: 'GRA-C',
          status: 'CANCELED',
          outletId: OUTLET_A.id,
          businessDate: '2026-12-01',
          goodsReceiptId: GR_ID,
          grDocNo: 'GR-OUT01-1226-0003',
          reason: 'BIAYA_SUSULAN',
          totalCostDelta: 0,
        },
      ],
      total: 2,
    })
    getGraMock.mockImplementation(async (arg?: unknown) => {
      const id = (arg as { data?: { id?: string } } | undefined)?.data?.id
      return {
        id: id ?? 'gra-posted',
        docNo: id === 'gra-canc' ? 'GRA-C' : 'GRA-P',
        status: id === 'gra-canc' ? 'CANCELED' : 'POSTED',
        cancelReason: id === 'gra-canc' ? 'dup' : null,
        outletId: OUTLET_A.id,
        businessDate: '2026-12-01',
        goodsReceiptId: GR_ID,
        grDocNo: 'GR-OUT01-1226-0003',
        reason: 'BIAYA_SUSULAN',
        isPkp: false,
        note: null,
        totalCostDelta: 0,
        totalPpnDelta: 0,
        lines: [],
      }
    })

    renderTab(true)
    await screen.findAllByText('GRA-P')

    await user.click(screen.getAllByRole('button', { name: 'GRA-P' })[0]!)
    expect(await screen.findByText('GR adjustment GRA-P')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Copy to new draft' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Close' }))

    await user.click(screen.getAllByRole('button', { name: 'GRA-C' })[0]!)
    expect(await screen.findByRole('button', { name: 'Copy to new draft' })).toBeTruthy()
  })

  it('hides VAT correction reason when source GR supplier is non-PKP and shows it when PKP', async () => {
    const user = userEvent.setup()
    getGrMock.mockResolvedValue({ isPkp: true, supplierIsPkp: false })
    renderTab(true)
    await screen.findAllByText('GRA-OUT01-1226-0001')

    await user.click(screen.getByRole('button', { name: 'New GR adjustment' }))
    await user.click(screen.getByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0003/ }))
    await user.click(screen.getByRole('combobox', { name: 'Reason' }))
    await screen.findByRole('option', { name: 'Late charge' })
    expect(screen.queryByRole('option', { name: 'VAT correction' })).toBeNull()

    await user.keyboard('{Escape}')
    getGrMock.mockResolvedValue({ isPkp: true, supplierIsPkp: true })
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(screen.getByRole('button', { name: 'New GR adjustment' }))
    await user.click(screen.getByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0003/ }))
    await user.click(screen.getByRole('combobox', { name: 'Reason' }))
    expect(await screen.findByRole('option', { name: 'VAT correction' })).toBeTruthy()
  })
})
