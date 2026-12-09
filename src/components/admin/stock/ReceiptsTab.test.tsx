// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { ReceiptsTab } from './ReceiptsTab'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const SUPPLIER_UMUM = {
  id: '00000000-0000-4000-8000-000000000031',
  name: 'Umum',
  contact: null,
  active: true,
  isSystem: true,
  isPkp: false,
}

const {
  optionsMock,
  receiptsMock,
  getGrMock,
  suppliersMock,
  outletCtxMock,
  lookupMock,
  saveDraftMock,
  postGrMock,
  cancelDocMock,
} = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  receiptsMock: vi.fn(async (_arg?: unknown) => ({ rows: [] as unknown[], total: 0 })),
  getGrMock: vi.fn(async (_arg?: unknown) => null as unknown),
  suppliersMock: vi.fn(async () => [] as unknown[]),
  outletCtxMock: vi.fn(async () => ({ isPkp: false, today: '2026-12-08', ppnRate: '11' as string | null })),
  lookupMock: vi.fn(async (_arg?: unknown) => null as unknown),
  saveDraftMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'draft-1', docNo: 'DRAFT-1', warnings: [] as unknown[] } })),
  postGrMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'draft-1', docNo: 'GR-OUT01-1226-0001', totalValue: 1000, invoiceTotal: 1000, applied: true } })),
  cancelDocMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { docNo: 'DRAFT-1' } })),
}))

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))
vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listGrPageFn: receiptsMock,
  getGrFn: getGrMock,
  getGrOutletContextFn: outletCtxMock,
  listSuppliersFn: suppliersMock,
  listSkuOptionsFn: async () => [
    {
      skuId: '00000000-0000-4000-8000-000000000001',
      skuCode: 'SUSU',
      productName: 'Susu UHT',
      productType: 'RETAIL' as const,
      baseUomId: '00000000-0000-4000-8000-000000000011',
      baseUomCode: 'pcs',
      taxable: true,
      uoms: [
        { uomId: '00000000-0000-4000-8000-000000000011', uomCode: 'pcs', factor: '1', isBase: true },
        { uomId: '00000000-0000-4000-8000-000000000013', uomCode: 'dus', factor: '12', isBase: false },
      ],
    },
    {
      skuId: '00000000-0000-4000-8000-000000000002',
      skuCode: 'NASI',
      productName: 'Nasi Goreng',
      productType: 'MENU_FNB' as const,
      baseUomId: '00000000-0000-4000-8000-000000000011',
      baseUomCode: 'pcs',
      taxable: false,
      uoms: [{ uomId: '00000000-0000-4000-8000-000000000011', uomCode: 'pcs', factor: '1', isBase: true }],
    },
    {
      skuId: '00000000-0000-4000-8000-000000000003',
      skuCode: 'GULA',
      productName: 'Gula Pasir',
      productType: 'RETAIL' as const,
      baseUomId: '00000000-0000-4000-8000-000000000011',
      baseUomCode: 'pcs',
      taxable: false,
      uoms: [{ uomId: '00000000-0000-4000-8000-000000000011', uomCode: 'pcs', factor: '1', isBase: true }],
    },
  ],
  lookupStockBarcodeFn: lookupMock,
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: cancelDocMock,
  postGrFn: postGrMock,
  saveGrDraftFn: saveDraftMock,
  updateGrHeaderFn: vi.fn(async () => ({ ok: true as const, data: { id: 'g1' } })),
}))

function renderTab(props: { canViewCost?: boolean; canCostAdjust?: boolean } = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ReceiptsTab canViewCost={props.canViewCost ?? true} canCostAdjust={props.canCostAdjust ?? false} />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  optionsMock.mockResolvedValue([OUTLET_A])
  suppliersMock.mockResolvedValue([SUPPLIER_UMUM])
  outletCtxMock.mockResolvedValue({ isPkp: false, today: '2026-12-08', ppnRate: '11' })
  saveDraftMock.mockClear()
  cancelDocMock.mockClear()
  receiptsMock.mockClear()
  getGrMock.mockResolvedValue(null)
  saveDraftMock.mockResolvedValue({ ok: true, data: { id: 'draft-1', docNo: 'DRAFT-1', warnings: [] } })
  const defaultRows = [
    {
      id: 'g1',
      docNo: 'GR-1',
      status: 'POSTED',
      outletId: OUTLET_A.id,
      businessDate: '2026-11-20',
      supplierId: SUPPLIER_UMUM.id,
      supplierRef: 'FAK-001',
      noInvoiceReason: null,
      invoiceTotal: 10000,
      totalValue: 10000,
    },
    {
      id: 'g2',
      docNo: 'GR-2',
      status: 'POSTED',
      outletId: 'o-gone',
      businessDate: '2026-11-20',
      supplierId: SUPPLIER_UMUM.id,
      supplierRef: null,
      noInvoiceReason: 'Pasar',
      invoiceTotal: 25000,
      totalValue: 25000,
    },
  ]
  receiptsMock.mockResolvedValue({ rows: defaultRows, total: defaultRows.length })
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('ReceiptsTab', () => {
  it('shows invoice number and invoice total in the list, and shows No invoice when supplierRef is null', async () => {
    renderTab()

    expect((await screen.findAllByText('GR-1')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('FAK-001').length).toBeGreaterThan(0)
    expect(screen.getAllByText('No invoice').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Other outlet').length).toBeGreaterThan(0)
    expect(screen.queryByText(/o-gone/)).toBeNull()
  })

  it('defaults to Umum supplier, previews invoice total, and saves draft with supplierId and without businessDate', async () => {
    const user = userEvent.setup()
    renderTab()
    await screen.findAllByText('GR-1')

    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    await user.click(screen.getByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))

    await user.click(screen.getByRole('combobox', { name: 'Item' }))
    await user.click(await screen.findByRole('option', { name: /Susu UHT/ }))

    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText('Unit price'), { target: { value: '2000' } })
    fireEvent.blur(screen.getByLabelText('Unit price'))

    expect(screen.getAllByText(/10,000/).length).toBeGreaterThan(0)

    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await vi.waitFor(() => expect(saveDraftMock).toHaveBeenCalledTimes(1))

    const sentPayload = (saveDraftMock.mock.calls[0]![0] as { data: Record<string, unknown> }).data
    expect(sentPayload.supplierId).toBe(SUPPLIER_UMUM.id)
    expect(sentPayload).not.toHaveProperty('businessDate')
  })

  it('displays duplicateInvoice warning returned by saveGrDraftFn', async () => {
    const user = userEvent.setup()
    saveDraftMock.mockResolvedValueOnce({
      ok: true,
      data: {
        id: 'draft-dup',
        docNo: 'DRAFT-DUP',
        warnings: [{ key: 'admin.stock.warn.duplicateInvoice', params: { docNo: 'GR-OUT01-1126-0001' } }],
      },
    })
    renderTab()
    await screen.findAllByText('GR-1')

    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    await user.click(screen.getByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await user.click(screen.getByRole('combobox', { name: 'Item' }))
    await user.click(await screen.findByRole('option', { name: /Susu UHT/ }))
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '1' } })

    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await screen.findByText(/already used on GR-OUT01-1126-0001/)).toBeTruthy()
  })

  it('hides the Line cost column when canViewCost is false and shows it when true', async () => {
    const user = userEvent.setup()
    renderTab({ canViewCost: false })
    await screen.findAllByText('GR-1')
    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    expect(screen.queryByText('Line cost')).toBeNull()

    cleanup()
    renderTab({ canViewCost: true })
    await screen.findAllByText('GR-1')
    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    expect(screen.getByText('Line cost')).toBeTruthy()
  })

  it('toggles between Invoice no. and Reason for no invoice via the No invoice checkbox', async () => {
    const user = userEvent.setup()
    renderTab()
    await screen.findAllByText('GR-1')

    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    expect(screen.getByLabelText('Invoice no.')).toBeTruthy()
    expect(screen.queryByLabelText('Reason for no invoice')).toBeNull()

    await user.click(screen.getByRole('checkbox', { name: 'No invoice' }))
    expect(screen.queryByLabelText('Invoice no.')).toBeNull()
    expect(screen.getByLabelText('Reason for no invoice')).toBeTruthy()
  })

  it('clears typed unit price when switching the line unit', async () => {
    const user = userEvent.setup()
    renderTab()
    await screen.findAllByText('GR-1')

    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    await user.click(screen.getByRole('combobox', { name: 'Item' }))
    await user.click(await screen.findByRole('option', { name: /Susu UHT/ }))

    const unitPrice = screen.getByLabelText('Unit price') as HTMLInputElement
    fireEvent.change(unitPrice, { target: { value: '2000' } })
    fireEvent.blur(unitPrice)
    expect(unitPrice.value).toBe('2.000')

    await user.click(screen.getByRole('combobox', { name: 'Unit' }))
    await user.click(await screen.findByRole('option', { name: 'dus' }))
    expect((screen.getByLabelText('Unit price') as HTMLInputElement).value).toBe('')
  })

  it('shows non-blocking duplicate line warning when two lines have the same SKU and unit', async () => {
    const user = userEvent.setup()
    renderTab()
    await screen.findAllByText('GR-1')

    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    await user.click(screen.getByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))

    await user.click(screen.getByRole('combobox', { name: 'Item' }))
    await user.click(await screen.findByRole('option', { name: /Susu UHT/ }))

    await user.click(screen.getByRole('button', { name: 'Add line' }))
    const itemBoxes = screen.getAllByRole('combobox', { name: 'Item' })
    await user.click(itemBoxes[1]!)
    await user.click(await screen.findByRole('option', { name: /Susu UHT/ }))

    expect(screen.getByText('This SKU and unit are already on line 1.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('keeps the typed unit price when tabbing through the derived gross value', async () => {
    const user = userEvent.setup()
    renderTab()
    await screen.findAllByText('GR-1')
    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    await user.click(screen.getByRole('combobox', { name: 'Item' }))
    await user.click(await screen.findByRole('option', { name: /Susu UHT/ }))

    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '10' } })
    fireEvent.change(screen.getByLabelText('Unit price'), { target: { value: '2000' } })
    fireEvent.blur(screen.getByLabelText('Unit price'))
    const gross = screen.getByLabelText('Gross') as HTMLInputElement
    expect(gross.value).toBe('20.000')

    fireEvent.focus(gross)
    fireEvent.blur(gross)
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '5' } })
    expect(gross.value).toBe('10.000')
    expect((screen.getByLabelText('Unit price') as HTMLInputElement).value).toBe('2.000')
  })

  it('keeps Save enabled and shows per-field errors instead (DESIGN CMP-28)', async () => {
    const user = userEvent.setup()
    renderTab()
    await screen.findAllByText('GR-1')

    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    const save = screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement
    expect(save.disabled).toBe(false)

    await user.click(save)
    expect(screen.getByText('Select outlet first.')).toBeTruthy()
    expect(screen.getByText('The document must have at least one line.')).toBeTruthy()
    expect(document.activeElement?.id).toBe('gr-outlet')
    expect(saveDraftMock).not.toHaveBeenCalled()

    // Errors follow the form live once shown.
    await user.click(screen.getByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    expect(screen.queryByText('Select outlet first.')).toBeNull()
    await user.click(screen.getByRole('combobox', { name: 'Item' }))
    await user.click(await screen.findByRole('option', { name: /Susu UHT/ }))
    expect(screen.queryByText('The document must have at least one line.')).toBeNull()

    // A quantity rejected by the locale parser blocks the save.
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '1,5' } })
    await user.click(save)
    expect(saveDraftMock).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '1.5' } })

    // A new receipt has no Post button until its first draft is saved.
    expect(screen.queryByRole('button', { name: 'Post receipt' })).toBeNull()
    await user.click(save)
    await vi.waitFor(() => expect(saveDraftMock).toHaveBeenCalledTimes(1))

    // Posting additionally needs the invoice number.
    await user.click(await screen.findByRole('button', { name: 'Post receipt' }))
    expect(screen.getByText('Enter the supplier invoice number, or tick "No invoice" and give a reason.')).toBeTruthy()
    expect(saveDraftMock).toHaveBeenCalledTimes(1)
  })

  it('defaults invoice date to outlet today, warns on future date without blocking, and keeps it visible when No invoice is checked', async () => {
    const user = userEvent.setup()
    renderTab()
    await screen.findAllByText('GR-1')

    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    await user.click(screen.getByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))

    const dateInput = await screen.findByLabelText('Invoice date') as HTMLInputElement
    await vi.waitFor(() => expect(dateInput.value).toBe('12/08/2026'))

    fireEvent.focus(dateInput)
    fireEvent.change(dateInput, { target: { value: '12/10/2026' } })
    fireEvent.blur(dateInput)
    expect(screen.getByText('The invoice date is in the future.')).toBeTruthy()

    await user.click(screen.getByRole('checkbox', { name: 'No invoice' }))
    expect(screen.getByLabelText('Invoice date')).toBeTruthy()
  })

  it('cancels a saved draft with a reason and renders CANCELED detail read-only', async () => {
    const user = userEvent.setup()
    const draftRows = [
      {
        id: 'gr-draft',
        docNo: 'DRAFT-9',
        status: 'DRAFT',
        outletId: OUTLET_A.id,
        businessDate: '2026-12-01',
        supplierId: SUPPLIER_UMUM.id,
        supplierRef: 'FAK-9',
        noInvoiceReason: null,
        invoiceTotal: 5000,
        totalValue: 5000,
      },
      {
        id: 'gr-canc',
        docNo: 'DRAFT-C',
        status: 'CANCELED',
        outletId: OUTLET_A.id,
        businessDate: '2026-12-01',
        supplierId: SUPPLIER_UMUM.id,
        supplierRef: 'FAK-C',
        noInvoiceReason: null,
        invoiceTotal: 5000,
        totalValue: 5000,
      },
    ]
    receiptsMock.mockResolvedValue({ rows: draftRows, total: draftRows.length })
    getGrMock.mockImplementation(async (arg?: unknown) => {
      const id = (arg as { data?: { id?: string } } | undefined)?.data?.id
      if (id === 'gr-draft') {
        return {
          id: 'gr-draft',
          docNo: 'DRAFT-9',
          status: 'DRAFT',
          cancelReason: null,
          outletId: OUTLET_A.id,
          businessDate: '2026-12-01',
          supplierId: SUPPLIER_UMUM.id,
          supplierRef: 'FAK-9',
          noInvoiceReason: null,
          supplierInvoiceDate: '2026-12-01',
          note: null,
          isPkp: false,
          supplierIsPkp: false,
          pricesIncludePpn: false,
          docDiscountType: null,
          docDiscountPct: null,
          docDiscountInput: null,
          docDiscountAmount: 0,
          grossTotal: 5000,
          lineDiscountTotal: 0,
          chargesTotal: 0,
          ppnAmount: 0,
          invoiceTotal: 5000,
          allocMode: 'AUTO',
          totalValue: 5000,
          charges: [],
          lines: [
            {
              id: 'l1',
              lineNo: 1,
              skuId: '00000000-0000-4000-8000-000000000001',
              uomId: '00000000-0000-4000-8000-000000000011',
              qty: '1',
              qtyBonus: '0',
              conversionFactor: '1',
              qtyBase: '1',
              qtyBonusBase: '0',
              unitCost: 5000,
              lineValueInput: null,
              lineValue: 5000,
              discountType: null,
              discountPct: null,
              discountInput: null,
              lineDiscount: 0,
              lineNet: 5000,
              taxable: false,
              docDiscountAllocInput: null,
              docDiscountAlloc: 0,
              chargeAlloc: 0,
              ppnAlloc: 0,
              costValue: 5000,
            },
          ],
        }
      }
      return {
        id: 'gr-canc',
        docNo: 'DRAFT-C',
        status: 'CANCELED',
        cancelReason: 'wrong supplier',
        outletId: OUTLET_A.id,
        businessDate: '2026-12-01',
        supplierId: SUPPLIER_UMUM.id,
        supplierRef: 'FAK-C',
        noInvoiceReason: null,
        supplierInvoiceDate: null,
        note: null,
        isPkp: false,
        supplierIsPkp: false,
        pricesIncludePpn: false,
        docDiscountType: null,
        docDiscountPct: null,
        docDiscountInput: null,
        docDiscountAmount: 0,
        grossTotal: 5000,
        lineDiscountTotal: 0,
        chargesTotal: 0,
        ppnAmount: 0,
        invoiceTotal: 5000,
        allocMode: 'AUTO',
        totalValue: 5000,
        charges: [],
        lines: [],
      }
    })

    renderTab({ canViewCost: true, canCostAdjust: true })
    await screen.findAllByText('DRAFT-C')

    // CANCELED row opens read-only panel with reason and without Correct header
    await user.click(screen.getAllByRole('button', { name: 'DRAFT-C' })[0]!)
    expect(await screen.findByText('Canceled: wrong supplier')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Correct header' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Close' }))

    // Unsaved form does not have Cancel draft
    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    expect(screen.queryByRole('button', { name: 'Cancel draft' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    // Saved draft opens with Cancel draft -> submits cancelStockDocDraftFn with GR
    await user.click(screen.getAllByRole('button', { name: 'DRAFT-9' })[0]!)
    await user.click(await screen.findByRole('button', { name: 'Cancel draft' }))
    await user.type(await screen.findByLabelText('Reason for canceling'), 'duplicate entry')
    await user.click(screen.getAllByRole('button', { name: 'Cancel draft' }).at(-1)!)

    await vi.waitFor(() =>
      expect(cancelDocMock).toHaveBeenCalledWith({
        data: { kind: 'GR', id: 'gr-draft', reason: 'duplicate entry' },
      }),
    )
  })

  it('filters by debounced search, status, default 30-day range, and paginates', async () => {
    const user = userEvent.setup()
    const fifty = Array.from({ length: 50 }, (_, i) => ({
      id: `gr-${i}`,
      docNo: `GR-${i + 1}`,
      status: 'POSTED',
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      supplierId: SUPPLIER_UMUM.id,
      supplierRef: null,
      noInvoiceReason: 'x',
      invoiceTotal: 1000,
      totalValue: 1000,
    }))
    receiptsMock.mockResolvedValue({ rows: fifty, total: 120 })
    renderTab()

    await screen.findByText('Showing 1–50 of 120')
    expect(receiptsMock).toHaveBeenCalledWith({
      data: expect.objectContaining({ dateFrom: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), dateTo: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), page: 1 }),
    })

    await user.click(screen.getByRole('button', { name: 'Next' }))
    await vi.waitFor(() => expect(receiptsMock).toHaveBeenLastCalledWith({ data: expect.objectContaining({ page: 2 }) }))

    await user.type(screen.getByLabelText('Search document no., invoice, or product'), 'susu')
    await vi.waitFor(
      () => expect(receiptsMock).toHaveBeenLastCalledWith({ data: expect.objectContaining({ q: 'susu', page: 1 }) }),
      // Debounce plus list re-render can pass the 1 s default when the whole suite runs in parallel.
      { timeout: 3000 },
    )

    await user.click(screen.getByRole('combobox', { name: 'Status' }))
    await user.click(await screen.findByRole('option', { name: 'Draft' }))
    await vi.waitFor(() =>
      expect(receiptsMock).toHaveBeenLastCalledWith({ data: expect.objectContaining({ status: 'DRAFT', page: 1 }) }),
    )
  })

  it('copies a POSTED GR into an unsaved draft without invoice/note, and opens DRAFT without Copy button', async () => {
    const user = userEvent.setup()
    receiptsMock.mockResolvedValue({
      rows: [
        {
          id: 'g-posted',
          docNo: 'GR-100',
          status: 'POSTED',
          outletId: OUTLET_A.id,
          businessDate: '2026-12-01',
          supplierId: SUPPLIER_UMUM.id,
          supplierRef: 'FAK-100',
          noInvoiceReason: null,
          invoiceTotal: 5000,
          totalValue: 5000,
        },
        {
          id: 'g-draft',
          docNo: 'DRAFT-100',
          status: 'DRAFT',
          outletId: OUTLET_A.id,
          businessDate: '2026-12-01',
          supplierId: SUPPLIER_UMUM.id,
          supplierRef: 'FAK-D',
          noInvoiceReason: null,
          invoiceTotal: 5000,
          totalValue: 5000,
        },
      ],
      total: 2,
    })
    getGrMock.mockImplementation(async (arg?: unknown) => {
      const id = (arg as { data?: { id?: string } } | undefined)?.data?.id
      return {
        id: id ?? 'g-posted',
        docNo: id === 'g-draft' ? 'DRAFT-100' : 'GR-100',
        status: id === 'g-draft' ? 'DRAFT' : 'POSTED',
        cancelReason: null,
        outletId: OUTLET_A.id,
        businessDate: '2026-12-01',
        supplierId: SUPPLIER_UMUM.id,
        supplierRef: 'FAK-100',
        noInvoiceReason: null,
        supplierInvoiceDate: '2026-12-01',
        note: 'Old note',
        isPkp: false,
        supplierIsPkp: false,
        pricesIncludePpn: false,
        docDiscountType: null,
        docDiscountPct: null,
        docDiscountInput: null,
        docDiscountAmount: 0,
        grossTotal: 5000,
        lineDiscountTotal: 0,
        chargesTotal: 0,
        ppnAmount: 0,
        invoiceTotal: 5000,
        allocMode: 'AUTO',
        totalValue: 5000,
        charges: [],
        lines: [
          {
            id: 'l1',
            lineNo: 1,
            skuId: '00000000-0000-4000-8000-000000000001',
            uomId: '00000000-0000-4000-8000-000000000011',
            qty: '3',
            qtyBonus: '0',
            conversionFactor: '1',
            qtyBase: '3',
            qtyBonusBase: '0',
            unitCost: 5000,
            lineValueInput: null,
            lineValue: 15000,
            discountType: null,
            discountPct: null,
            discountInput: null,
            lineDiscount: 0,
            lineNet: 15000,
            taxable: true,
            docDiscountAllocInput: null,
            docDiscountAlloc: 0,
            chargeAlloc: 0,
            ppnAlloc: 0,
            costValue: 15000,
          },
        ],
      }
    })

    renderTab()
    await screen.findAllByText('GR-100')

    await user.click(screen.getAllByRole('button', { name: 'GR-100' })[0]!)
    await user.click(await screen.findByRole('button', { name: 'Copy to new draft' }))

    expect((await screen.findByLabelText('Invoice no.') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('Note') as HTMLInputElement).value).toBe('')
    expect(screen.getAllByRole('combobox', { name: 'Item' })[0]!.textContent).toContain('Susu UHT')

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(screen.getAllByRole('button', { name: 'DRAFT-100' })[0]!)
    await screen.findByLabelText('Invoice no.')
    expect(screen.queryByRole('button', { name: 'Copy to new draft' })).toBeNull()
  })

  it('formats GR detail line quantity according to active locale', async () => {
    const user = userEvent.setup()
    await changeLocale('id-ID')
    receiptsMock.mockResolvedValue({
      rows: [
        {
          id: 'gr-1500',
          docNo: 'GR-1500',
          status: 'POSTED',
          outletId: OUTLET_A.id,
          supplierId: SUPPLIER_UMUM.id,
          businessDate: '2026-11-20',
          supplierInvoiceDate: '2026-11-20',
          supplierRef: 'FAK-1500',
          noInvoiceReason: null,
          invoiceTotal: 7500000,
          totalValue: 7500000,
        },
      ],
      total: 1,
    })
    getGrMock.mockResolvedValue({
      id: 'gr-1500',
      docNo: 'GR-1500',
      status: 'POSTED',
      cancelReason: null,
      outletId: OUTLET_A.id,
      supplierId: SUPPLIER_UMUM.id,
      businessDate: '2026-11-20',
      invoiceDate: '2026-11-20',
      invoiceNo: null,
      note: null,
      isPkp: false,
      docDiscountType: null,
      docDiscountPct: null,
      docDiscountInput: null,
      docDiscountAmount: 0,
      grossTotal: 5000,
      lineDiscountTotal: 0,
      chargesTotal: 0,
      ppnAmount: 0,
      invoiceTotal: 5000,
      allocMode: 'AUTO',
      totalValue: 5000,
      charges: [],
      lines: [
        {
          id: 'l1',
          lineNo: 1,
          skuId: '00000000-0000-4000-8000-000000000001',
          skuCode: 'SUSU',
          productName: 'Susu UHT',
          uomId: '00000000-0000-4000-8000-000000000011',
          uomCode: 'pcs',
          qty: '1500.0000',
          qtyBonus: '0',
          conversionFactor: '1',
          qtyBase: '1500.0000',
          qtyBonusBase: '0',
          unitCost: 5000,
          lineValue: 7500000,
          discountType: null,
          discountPct: null,
          discountInput: null,
          lineDiscount: 0,
          lineNet: 7500000,
          taxable: true,
          docDiscountAlloc: 0,
          chargeAlloc: 0,
          ppnAlloc: 0,
          costValue: 7500000,
        },
      ],
    })

    renderTab()
    await user.click((await screen.findAllByRole('button', { name: 'GR-1500' }))[0]!)
    expect((await screen.findAllByText(/^1\.500\b/)).length).toBeGreaterThan(0)
  })

  it('shows every line field read-only in the GR detail, deriving the unit price of a gross-typed line', async () => {
    const user = userEvent.setup()
    await changeLocale('en-US')
    receiptsMock.mockResolvedValue({
      rows: [
        {
          id: 'gr-2000',
          docNo: 'GR-2000',
          status: 'POSTED',
          outletId: OUTLET_A.id,
          supplierId: SUPPLIER_UMUM.id,
          businessDate: '2026-11-20',
          supplierInvoiceDate: '2026-11-20',
          supplierRef: 'FAK-2000',
          noInvoiceReason: null,
          invoiceTotal: 114000,
          totalValue: 114000,
        },
      ],
      total: 1,
    })
    getGrMock.mockResolvedValue({
      id: 'gr-2000',
      docNo: 'GR-2000',
      status: 'POSTED',
      cancelReason: null,
      outletId: OUTLET_A.id,
      supplierId: SUPPLIER_UMUM.id,
      businessDate: '2026-11-20',
      supplierInvoiceDate: '2026-11-20',
      supplierRef: 'FAK-2000',
      noInvoiceReason: null,
      note: null,
      isPkp: false,
      pricesIncludePpn: false,
      docDiscountAmount: 0,
      grossTotal: 120000,
      lineDiscountTotal: 6000,
      chargesTotal: 0,
      ppnAmount: 0,
      invoiceTotal: 114000,
      totalValue: 114000,
      charges: [],
      lines: [
        {
          id: 'l1',
          lineNo: 1,
          skuId: '00000000-0000-4000-8000-000000000001',
          skuCode: 'SUSU',
          productName: 'Susu UHT',
          uomId: '00000000-0000-4000-8000-000000000013',
          uomCode: 'dus',
          qty: '10',
          qtyBonus: '0',
          unitCost: null,
          lineValue: 120000,
          discountType: 'PERCENT',
          discountPct: '5',
          lineDiscount: 6000,
          lineNet: 114000,
          taxable: false,
          costValue: 114000,
        },
      ],
    })

    renderTab()
    await user.click((await screen.findAllByRole('button', { name: 'GR-2000' }))[0]!)
    const row = (await screen.findByText('SUSU — Susu UHT')).closest('tr')!
    const cells = within(row)
    expect(cells.getByText('dus')).toBeTruthy()
    expect(cells.getByText(/^Rp ?12[.,]000$/)).toBeTruthy()
    expect(cells.getByText(/^Rp ?120[.,]000$/)).toBeTruthy()
    expect(cells.getByText('5%')).toBeTruthy()
    expect(cells.getByText('No')).toBeTruthy()
  })

  it('suggests PPN for PKP supplier, preserves manual edits until triggers change, hides PPN for Umum, and computes V-68 inclusive mode', async () => {
    const user = userEvent.setup()
    const SUPPLIER_PKP = {
      id: '00000000-0000-4000-8000-000000000032',
      name: 'PT PKP',
      contact: null,
      active: true,
      isSystem: false,
      isPkp: true,
    }
    suppliersMock.mockResolvedValue([SUPPLIER_UMUM, SUPPLIER_PKP])
    renderTab()
    await screen.findAllByText('GR-1')

    // 4. Non-PKP supplier "Umum" hides PPN field & switch and submits ppnAmount: 0, pricesIncludePpn: false
    await user.click(screen.getByRole('button', { name: 'New receipt' }))
    expect(screen.queryByLabelText('VAT from invoice')).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Prices include VAT' })).toBeNull()

    await user.click(screen.getByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await user.click(screen.getByRole('combobox', { name: 'Item' }))
    await user.click(await screen.findByRole('option', { name: /Susu UHT/ }))
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '10' } })
    fireEvent.change(screen.getByLabelText('Unit price'), { target: { value: '10000' } })
    fireEvent.blur(screen.getByLabelText('Unit price'))
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await vi.waitFor(() =>
      expect(saveDraftMock).toHaveBeenCalledWith({
        data: expect.objectContaining({ ppnAmount: 0, pricesIncludePpn: false }),
      }),
    )

    // 1. Switch to PKP supplier -> PPN field shows 11,000 + suggestion hint
    await user.click(screen.getByRole('combobox', { name: 'Supplier' }))
    await user.click(await screen.findByRole('option', { name: 'PT PKP' }))
    const ppnInput = await screen.findByLabelText('VAT from invoice') as HTMLInputElement
    await vi.waitFor(() => expect(ppnInput.value).toBe('11.000'))
    expect(screen.getByText('Suggested from the 11% VAT rate. Change it if the invoice differs.')).toBeTruthy()

    // 2 & 3. Manual PPN 10,900 stays when note changes, and re-suggests when qty changes
    fireEvent.focus(ppnInput)
    fireEvent.change(ppnInput, { target: { value: '10900' } })
    fireEvent.blur(ppnInput)
    expect(ppnInput.value).toBe('10.900')
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'keep manual ppn' } })
    expect(ppnInput.value).toBe('10.900')
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '20' } })
    expect(ppnInput.value).toBe('22.000')
    expect(screen.getByText('Suggested from the 11% VAT rate. Change it if the invoice differs.')).toBeTruthy()

    // 7. V-68 inclusive switch mode
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '10' } })
    fireEvent.change(screen.getByLabelText('Unit price'), { target: { value: '11100' } })
    fireEvent.blur(screen.getByLabelText('Unit price'))
    await user.click(screen.getAllByRole('radio', { name: '%' })[0]!)
    fireEvent.change(screen.getByLabelText('Discount %'), { target: { value: '10' } })
    await user.click(screen.getByRole('button', { name: 'Add line' }))
    await user.click(screen.getAllByRole('combobox', { name: 'Item' })[1]!)
    await user.click(await screen.findByRole('option', { name: /Gula Pasir/ }))
    fireEvent.change(screen.getAllByLabelText('Qty')[1]!, { target: { value: '1' } })
    // Typing the gross value derives the unit price on the same line (DESIGN SCR-A06).
    const gross2 = screen.getAllByLabelText('Gross')[1]! as HTMLInputElement
    fireEvent.focus(gross2)
    fireEvent.change(gross2, { target: { value: '75000' } })
    fireEvent.blur(gross2)
    expect((screen.getAllByLabelText('Unit price')[1] as HTMLInputElement).value).toBe('75.000')
    // The first line was typed as a unit price, so its gross is derived: 10 x 11,100.
    expect((screen.getAllByLabelText('Gross')[0] as HTMLInputElement).value).toBe('111.000')

    await user.click(screen.getByRole('switch', { name: 'Prices include VAT' }))
    await vi.waitFor(() => expect(ppnInput.value).toBe('9.900'))
    expect(screen.getAllByText(/175,000/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/174,900/).length).toBeGreaterThan(0)
  })

  it.each([null, '11'] as const)('keeps stored PPN when reopening a PKP draft (ppnRate %s)', async (ppnRate) => {
    const user = userEvent.setup()
    const SUPPLIER_PKP = {
      id: '00000000-0000-4000-8000-000000000032',
      name: 'PT PKP',
      contact: null,
      active: true,
      isSystem: false,
      isPkp: true,
    }
    suppliersMock.mockResolvedValue([SUPPLIER_UMUM, SUPPLIER_PKP])
    outletCtxMock.mockResolvedValue({ isPkp: false, today: '2026-12-08', ppnRate })
    receiptsMock.mockResolvedValue({
      rows: [
        {
          id: 'gr-pkp-draft',
          docNo: 'DRAFT-PKP',
          status: 'DRAFT',
          outletId: OUTLET_A.id,
          supplierId: SUPPLIER_PKP.id,
          businessDate: '2026-12-01',
          supplierInvoiceDate: '2026-12-01',
          supplierRef: 'FAK-P',
          noInvoiceReason: null,
          invoiceTotal: 105000,
          totalValue: 105000,
        },
      ],
      total: 1,
    })
    getGrMock.mockResolvedValue({
      id: 'gr-pkp-draft',
      docNo: 'DRAFT-PKP',
      status: 'DRAFT',
      cancelReason: null,
      outletId: OUTLET_A.id,
      supplierId: SUPPLIER_PKP.id,
      businessDate: '2026-12-01',
      supplierRef: 'FAK-P',
      noInvoiceReason: null,
      supplierInvoiceDate: '2026-12-01',
      note: null,
      isPkp: false,
      supplierIsPkp: true,
      pricesIncludePpn: false,
      docDiscountType: null,
      docDiscountPct: null,
      docDiscountInput: null,
      docDiscountAmount: 0,
      grossTotal: 100000,
      lineDiscountTotal: 0,
      chargesTotal: 0,
      ppnAmount: 5000,
      invoiceTotal: 105000,
      allocMode: 'AUTO',
      totalValue: 105000,
      charges: [],
      lines: [
        {
          id: 'l1',
          lineNo: 1,
          skuId: '00000000-0000-4000-8000-000000000001',
          uomId: '00000000-0000-4000-8000-000000000011',
          qty: '10',
          qtyBonus: '0',
          conversionFactor: '1',
          qtyBase: '10',
          qtyBonusBase: '0',
          unitCost: 10000,
          lineValueInput: null,
          lineValue: 100000,
          discountType: null,
          discountPct: null,
          discountInput: null,
          lineDiscount: 0,
          lineNet: 100000,
          taxable: true,
          docDiscountAllocInput: null,
          docDiscountAlloc: 0,
          chargeAlloc: 0,
          ppnAlloc: 5000,
          costValue: 105000,
        },
      ],
    })

    renderTab()
    await user.click((await screen.findAllByRole('button', { name: 'DRAFT-PKP' }))[0]!)
    const ppnInput = await screen.findByLabelText('VAT from invoice') as HTMLInputElement
    const includeSwitch = screen.getByRole('switch', { name: 'Prices include VAT' }) as HTMLButtonElement
    if (ppnRate === null) {
      expect(includeSwitch.disabled).toBe(true)
      expect(screen.getByText('Set a VAT rate in Outlets & Settings to use the VAT suggestion and VAT-inclusive prices.')).toBeTruthy()
    } else {
      // Rate loaded (switch enabled): the 11% suggestion (11,000) must not overwrite the stored PPN.
      await vi.waitFor(() => expect(includeSwitch.disabled).toBe(false))
    }
    expect(ppnInput.value).toBe('5.000')
  })

  it('shows VAT-inclusive mode help text in GrDetailPanel when pricesIncludePpn is true', async () => {
    const user = userEvent.setup()
    receiptsMock.mockResolvedValue({
      rows: [
        {
          id: 'gr-inc',
          docNo: 'GR-INC',
          status: 'POSTED',
          outletId: OUTLET_A.id,
          supplierId: SUPPLIER_UMUM.id,
          businessDate: '2026-12-01',
          supplierInvoiceDate: '2026-12-01',
          supplierRef: 'FAK-INC',
          noInvoiceReason: null,
          invoiceTotal: 174900,
          totalValue: 165000,
        },
      ],
      total: 1,
    })
    getGrMock.mockResolvedValue({
      id: 'gr-inc',
      docNo: 'GR-INC',
      status: 'POSTED',
      cancelReason: null,
      outletId: OUTLET_A.id,
      supplierId: SUPPLIER_UMUM.id,
      businessDate: '2026-12-01',
      supplierRef: 'FAK-INC',
      noInvoiceReason: null,
      supplierInvoiceDate: '2026-12-01',
      note: null,
      isPkp: true,
      supplierIsPkp: true,
      pricesIncludePpn: true,
      docDiscountType: null,
      docDiscountPct: null,
      docDiscountInput: null,
      docDiscountAmount: 0,
      grossTotal: 175000,
      lineDiscountTotal: 10000,
      chargesTotal: 0,
      ppnAmount: 9900,
      invoiceTotal: 174900,
      allocMode: 'AUTO',
      totalValue: 165000,
      charges: [],
      lines: [],
    })

    renderTab()
    await user.click((await screen.findAllByRole('button', { name: 'GR-INC' }))[0]!)
    expect(await screen.findByText('Prices include VAT')).toBeTruthy()
    expect(
      screen.getByText(
        'Typed prices and fixed discounts already include VAT. Stored values and reports stay before VAT.',
      ),
    ).toBeTruthy()
  })
})
