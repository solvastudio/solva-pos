// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pickSkuSingle } from '../../../../tests/helpers/pick-sku'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { fromGrDetail } from './gr-form-state'
import { GrForm } from './GrForm'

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
  suppliersMock,
  outletCtxMock,
  lookupMock,
  saveDraftMock,
  postGrMock,
  cancelDocMock,
} = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  suppliersMock: vi.fn(async () => [] as unknown[]),
  outletCtxMock: vi.fn(async () => ({ isPkp: false, today: '2026-12-08', ppnRate: '11' as string | null })),
  lookupMock: vi.fn(async (_arg?: unknown) => null as unknown),
  saveDraftMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: { id: 'draft-1', docNo: 'DRAFT-1', warnings: [] as Array<{ key: string; params: Record<string, string> }> },
  })),
  postGrMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: { id: 'draft-1', docNo: 'GR-OUT01-1226-0001', totalValue: 1000, invoiceTotal: 1000, applied: true },
  })),
  cancelDocMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { docNo: 'DRAFT-1' } })),
}))

vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', async () => {
  const { makeStockSkuFns } = await import('../../../../tests/helpers/sku-picker-mocks')
  const uom = (id: string, code: string, factor: string, isBase: boolean) => ({ uomId: id, uomCode: code, factor, isBase })
  const PCS = '00000000-0000-4000-8000-000000000011'
  const DUS = '00000000-0000-4000-8000-000000000013'
  return {
    getGrOutletContextFn: outletCtxMock,
    listSuppliersFn: suppliersMock,
    lookupStockBarcodeFn: lookupMock,
    ...makeStockSkuFns([
      {
        skuId: '00000000-0000-4000-8000-000000000001', skuCode: 'SUSU', productName: 'Susu UHT',
        productType: 'RETAIL', baseUomId: PCS, baseUomCode: 'pcs', taxable: true,
        uoms: [uom(PCS, 'pcs', '1', true), uom(DUS, 'dus', '12', false)],
      },
      {
        skuId: '00000000-0000-4000-8000-000000000002', skuCode: 'NASI', productName: 'Nasi Goreng',
        productType: 'MENU_FNB', baseUomId: PCS, baseUomCode: 'pcs', taxable: false,
        uoms: [uom(PCS, 'pcs', '1', true)],
      },
      {
        skuId: '00000000-0000-4000-8000-000000000003', skuCode: 'GULA', productName: 'Gula Pasir',
        productType: 'RETAIL', baseUomId: PCS, baseUomCode: 'pcs', taxable: false,
        uoms: [uom(PCS, 'pcs', '1', true)],
      },
    ]),
  }
})
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: cancelDocMock,
  postGrFn: postGrMock,
  saveGrDraftFn: saveDraftMock,
}))

async function renderForm(
  props: Partial<React.ComponentProps<typeof GrForm>> & { canViewCost?: boolean } = {},
) {
  const callbacks = {
    onSaved: vi.fn(),
    onPosted: vi.fn(),
    onClose: vi.fn(),
    onCanceled: vi.fn(),
  }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const view = await renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <GrForm initial={null} canViewCost={props.canViewCost ?? true} {...callbacks} {...props} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { ...view, ...callbacks }
}

async function renderFormWithLeaveLink() {
  const callbacks = {
    onSaved: vi.fn(),
    onPosted: vi.fn(),
    onClose: vi.fn(),
    onCanceled: vi.fn(),
  }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <>
          <TenantPathLink path="/admin/catalog">Leave</TenantPathLink>
          <GrForm initial={null} canViewCost {...callbacks} />
        </>
      </ToastProvider>
    </QueryClientProvider>,
    { url: '/acme/admin/stock/documents/receipts/new' },
  )
}

beforeEach(async () => {
  lookupMock.mockReset()
  lookupMock.mockResolvedValue(null)
  optionsMock.mockResolvedValue([OUTLET_A])
  suppliersMock.mockResolvedValue([SUPPLIER_UMUM])
  outletCtxMock.mockResolvedValue({ isPkp: false, today: '2026-12-08', ppnRate: '11' })
  saveDraftMock.mockClear()
  postGrMock.mockClear()
  cancelDocMock.mockClear()
  saveDraftMock.mockResolvedValue({ ok: true, data: { id: 'draft-1', docNo: 'DRAFT-1', warnings: [] } })
  postGrMock.mockResolvedValue({
    ok: true,
    data: { id: 'draft-1', docNo: 'GR-OUT01-1226-0001', totalValue: 1000, invoiceTotal: 1000, applied: true },
  })
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('GrForm', () => {
  it('defaults to Umum supplier, previews invoice total, and saves draft with supplierId and without businessDate', async () => {
    const user = userEvent.setup()
    await renderForm()

    await user.click(await screen.findByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))

    await pickSkuSingle(user, screen.getByRole('button', { name: 'Item' }), 'Susu UHT', 'Choose item')

    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText('Unit price'), { target: { value: '2000' } })
    fireEvent.blur(screen.getByLabelText('Unit price'))

    expect(screen.getAllByText(/10,000/).length).toBeGreaterThan(0)

    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(saveDraftMock).toHaveBeenCalledTimes(1))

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
    await renderForm()

    await user.click(await screen.findByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await pickSkuSingle(user, screen.getByRole('button', { name: 'Item' }), 'Susu UHT', 'Choose item')
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '1' } })

    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await screen.findByText(/already used on GR-OUT01-1126-0001/)).toBeTruthy()
  })

  it('hides the Line cost column when canViewCost is false and shows it when true', async () => {
    await renderForm({ canViewCost: false })
    expect(screen.queryByText('Line cost')).toBeNull()

    cleanup()
    await renderForm({ canViewCost: true })
    expect(screen.getByText('Line cost')).toBeTruthy()
  })

  it('toggles between Invoice no. and Reason for no invoice via the No invoice checkbox', async () => {
    const user = userEvent.setup()
    await renderForm()

    expect(screen.getByLabelText('Invoice no.')).toBeTruthy()
    expect(screen.queryByLabelText('Reason for no invoice')).toBeNull()

    await user.click(screen.getByRole('checkbox', { name: 'No invoice' }))
    expect(screen.queryByLabelText('Invoice no.')).toBeNull()
    expect(screen.getByLabelText('Reason for no invoice')).toBeTruthy()
  })

  it('clears typed unit price when switching the line unit', async () => {
    const user = userEvent.setup()
    await renderForm()

    await pickSkuSingle(user, await screen.findByRole('button', { name: 'Item' }), 'Susu UHT', 'Choose item')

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
    await renderForm()

    await user.click(await screen.findByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))

    await pickSkuSingle(user, screen.getByRole('button', { name: 'Item' }), 'Susu UHT', 'Choose item')

    await user.click(screen.getByRole('button', { name: 'Add line' }))
    await pickSkuSingle(user, screen.getAllByRole('button', { name: 'Item' })[1]!, 'Susu UHT', 'Choose item')

    expect(screen.getByText('This SKU and unit are already on line 1.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('keeps the typed unit price when tabbing through the derived gross value', async () => {
    const user = userEvent.setup()
    await renderForm()

    await pickSkuSingle(user, await screen.findByRole('button', { name: 'Item' }), 'Susu UHT', 'Choose item')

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
    await renderForm()

    const save = screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement
    expect(save.disabled).toBe(false)

    await user.click(save)
    expect(screen.getByText('Select outlet first.')).toBeTruthy()
    expect(screen.getByText('The document must have at least one line.')).toBeTruthy()
    expect(document.activeElement?.id).toBe('gr-outlet')
    expect(saveDraftMock).not.toHaveBeenCalled()

    await user.click(screen.getByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    expect(screen.queryByText('Select outlet first.')).toBeNull()
    await pickSkuSingle(user, screen.getByRole('button', { name: 'Item' }), 'Susu UHT', 'Choose item')
    expect(screen.queryByText('The document must have at least one line.')).toBeNull()

    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '1,5' } })
    await user.click(save)
    expect(saveDraftMock).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '1.5' } })

    expect(screen.queryByRole('button', { name: 'Post receipt' })).toBeNull()
    await user.click(save)
    await waitFor(() => expect(saveDraftMock).toHaveBeenCalledTimes(1))

    await user.click(await screen.findByRole('button', { name: 'Post receipt' }))
    expect(screen.getByText('Enter the supplier invoice number, or tick "No invoice" and give a reason.')).toBeTruthy()
    expect(saveDraftMock).toHaveBeenCalledTimes(1)
  })

  it('defaults invoice date to outlet today, warns on future date without blocking, and keeps it visible when No invoice is checked', async () => {
    const user = userEvent.setup()
    await renderForm()

    await user.click(await screen.findByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))

    const dateInput = (await screen.findByLabelText('Invoice date')) as HTMLInputElement
    await waitFor(() => expect(dateInput.value).toBe('12/08/2026'))

    fireEvent.focus(dateInput)
    fireEvent.change(dateInput, { target: { value: '12/10/2026' } })
    fireEvent.blur(dateInput)
    expect(screen.getByText('The invoice date is in the future.')).toBeTruthy()

    await user.click(screen.getByRole('checkbox', { name: 'No invoice' }))
    expect(screen.getByLabelText('Invoice date')).toBeTruthy()
  })

  it('cancels a saved draft with a reason and hides Cancel draft on an unsaved form', async () => {
    const user = userEvent.setup()
    await renderForm()
    expect(screen.queryByRole('button', { name: 'Cancel draft' })).toBeNull()

    cleanup()
    const draftDetail = {
      id: 'gr-draft',
      docNo: 'DRAFT-9',
      outletId: OUTLET_A.id,
      supplierId: SUPPLIER_UMUM.id,
      supplierRef: 'FAK-9',
      noInvoiceReason: null,
      supplierInvoiceDate: '2026-12-01',
      note: null,
      pricesIncludePpn: false,
      docDiscountType: null,
      docDiscountPct: null,
      docDiscountInput: null,
      ppnAmount: 0,
      allocMode: 'AUTO' as const,
      charges: [],
      lines: [
        {
          skuId: '00000000-0000-4000-8000-000000000001',
          skuCode: 'SUSU',
          productName: 'Susu UHT',
          uomId: '00000000-0000-4000-8000-000000000011',
          uomCode: 'pcs',
          qty: '1',
          qtyBonus: '0',
          unitCost: 5000,
          lineValueInput: null,
          lineValue: 5000,
          discountType: null,
          discountPct: null,
          discountInput: null,
          taxable: false,
          docDiscountAllocInput: null,
          docDiscountAlloc: 0,
          chargeAlloc: 0,
        },
      ],
    }
    const { onCanceled } = await renderForm({
      initial: fromGrDetail(draftDetail),
      draftDocNo: 'DRAFT-9',
    })

    await user.click(await screen.findByRole('button', { name: 'Cancel draft' }))
    await user.type(await screen.findByLabelText('Reason for canceling'), 'duplicate entry')
    await user.click(screen.getAllByRole('button', { name: 'Cancel draft' }).at(-1)!)

    await waitFor(() =>
      expect(cancelDocMock).toHaveBeenCalledWith({
        data: { kind: 'GR', id: 'gr-draft', reason: 'duplicate entry' },
      }),
    )
    await waitFor(() => expect(onCanceled).toHaveBeenCalledTimes(1))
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
    await renderForm()

    expect(screen.queryByLabelText('VAT from invoice')).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Prices include VAT' })).toBeNull()

    await user.click(screen.getByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await pickSkuSingle(user, screen.getByRole('button', { name: 'Item' }), 'Susu UHT', 'Choose item')
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '10' } })
    fireEvent.change(screen.getByLabelText('Unit price'), { target: { value: '10000' } })
    fireEvent.blur(screen.getByLabelText('Unit price'))
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() =>
      expect(saveDraftMock).toHaveBeenCalledWith({
        data: expect.objectContaining({ ppnAmount: 0, pricesIncludePpn: false }),
      }),
    )

    await user.click(screen.getByRole('combobox', { name: 'Supplier' }))
    await user.click(await screen.findByRole('option', { name: 'PT PKP' }))
    const ppnInput = (await screen.findByLabelText('VAT from invoice')) as HTMLInputElement
    await waitFor(() => expect(ppnInput.value).toBe('11.000'))
    expect(screen.getByText('Suggested from the 11% VAT rate. Change it if the invoice differs.')).toBeTruthy()

    fireEvent.focus(ppnInput)
    fireEvent.change(ppnInput, { target: { value: '10900' } })
    fireEvent.blur(ppnInput)
    expect(ppnInput.value).toBe('10.900')
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'keep manual ppn' } })
    expect(ppnInput.value).toBe('10.900')
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '20' } })
    expect(ppnInput.value).toBe('22.000')
    expect(screen.getByText('Suggested from the 11% VAT rate. Change it if the invoice differs.')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '10' } })
    fireEvent.change(screen.getByLabelText('Unit price'), { target: { value: '11100' } })
    fireEvent.blur(screen.getByLabelText('Unit price'))
    await user.click(screen.getAllByRole('radio', { name: '%' })[0]!)
    fireEvent.change(screen.getByLabelText('Discount %'), { target: { value: '10' } })
    await user.click(screen.getByRole('button', { name: 'Add line' }))
    await pickSkuSingle(user, screen.getAllByRole('button', { name: 'Item' })[1]!, 'Gula Pasir', 'Choose item')
    fireEvent.change(screen.getAllByLabelText('Qty')[1]!, { target: { value: '1' } })
    const gross2 = screen.getAllByLabelText('Gross')[1]! as HTMLInputElement
    fireEvent.focus(gross2)
    fireEvent.change(gross2, { target: { value: '75000' } })
    fireEvent.blur(gross2)
    expect((screen.getAllByLabelText('Unit price')[1] as HTMLInputElement).value).toBe('75.000')
    expect((screen.getAllByLabelText('Gross')[0] as HTMLInputElement).value).toBe('111.000')

    await user.click(screen.getByRole('switch', { name: 'Prices include VAT' }))
    await waitFor(() => expect(ppnInput.value).toBe('9.900'))
    expect(screen.getAllByText(/175,000/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/174,900/).length).toBeGreaterThan(0)
  })

  it.each([null, '11'] as const)('keeps stored PPN when reopening a PKP draft (ppnRate %s)', async (ppnRate) => {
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
    const draftDetail = {
      id: 'gr-pkp-draft',
      docNo: 'DRAFT-PKP',
      outletId: OUTLET_A.id,
      supplierId: SUPPLIER_PKP.id,
      supplierRef: 'FAK-P',
      noInvoiceReason: null,
      supplierInvoiceDate: '2026-12-01',
      note: null,
      pricesIncludePpn: false,
      docDiscountType: null,
      docDiscountPct: null,
      docDiscountInput: null,
      ppnAmount: 5000,
      allocMode: 'AUTO' as const,
      charges: [],
      lines: [
        {
          skuId: '00000000-0000-4000-8000-000000000001',
          skuCode: 'SUSU',
          productName: 'Susu UHT',
          uomId: '00000000-0000-4000-8000-000000000011',
          uomCode: 'pcs',
          qty: '10',
          qtyBonus: '0',
          unitCost: 10000,
          lineValueInput: null,
          lineValue: 100000,
          discountType: null,
          discountPct: null,
          discountInput: null,
          taxable: true,
          docDiscountAllocInput: null,
          docDiscountAlloc: 0,
          chargeAlloc: 0,
        },
      ],
    }

    await renderForm({ initial: fromGrDetail(draftDetail), draftDocNo: 'DRAFT-PKP' })
    const ppnInput = (await screen.findByLabelText('VAT from invoice')) as HTMLInputElement
    const includeSwitch = screen.getByRole('switch', { name: 'Prices include VAT' }) as HTMLButtonElement
    if (ppnRate === null) {
      expect(includeSwitch.disabled).toBe(true)
      expect(screen.getByText('Set a VAT rate in Outlets & Settings to use the VAT suggestion and VAT-inclusive prices.')).toBeTruthy()
    } else {
      await waitFor(() => expect(includeSwitch.disabled).toBe(false))
    }
    expect(ppnInput.value).toBe('5.000')
  })

  it('reports a saved draft with its warnings to the page', async () => {
    saveDraftMock.mockResolvedValue({
      ok: true,
      data: {
        id: 'draft-1',
        docNo: 'DRAFT-1',
        warnings: [{ key: 'admin.stock.warn.duplicateInvoice', params: { docNo: 'GR-9' } }],
      },
    })
    const user = userEvent.setup()
    const { onSaved } = await renderForm()

    await user.click(await screen.findByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await pickSkuSingle(user, screen.getByRole('button', { name: 'Item' }), 'Susu UHT', 'Choose item')
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText('Unit price'), { target: { value: '2000' } })
    fireEvent.blur(screen.getByLabelText('Unit price'))

    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith({
        id: 'draft-1',
        docNo: 'DRAFT-1',
        warnings: [{ key: 'admin.stock.warn.duplicateInvoice', params: { docNo: 'GR-9' } }],
      }),
    )
  })

  it('reports a posted document to the page', async () => {
    const draftDetail = {
      id: 'draft-1',
      docNo: 'DRAFT-1',
      outletId: OUTLET_A.id,
      supplierId: SUPPLIER_UMUM.id,
      supplierRef: 'FAK-1',
      noInvoiceReason: null,
      supplierInvoiceDate: '2026-12-01',
      note: null,
      pricesIncludePpn: false,
      docDiscountType: null,
      docDiscountPct: null,
      docDiscountInput: null,
      ppnAmount: 0,
      allocMode: 'AUTO' as const,
      charges: [],
      lines: [
        {
          skuId: '00000000-0000-4000-8000-000000000001',
          skuCode: 'SUSU',
          productName: 'Susu UHT',
          uomId: '00000000-0000-4000-8000-000000000011',
          uomCode: 'pcs',
          qty: '1',
          qtyBonus: '0',
          unitCost: 1000,
          lineValueInput: null,
          lineValue: 1000,
          discountType: null,
          discountPct: null,
          discountInput: null,
          taxable: false,
          docDiscountAllocInput: null,
          docDiscountAlloc: 0,
          chargeAlloc: 0,
        },
      ],
    }
    const user = userEvent.setup()
    const { onPosted } = await renderForm({ initial: fromGrDetail(draftDetail), draftDocNo: 'DRAFT-1' })

    await user.click(await screen.findByRole('button', { name: 'Post receipt' }))
    const dialog = await screen.findByRole('dialog')
    const buttons = dialog.querySelectorAll('button')
    await user.click(buttons[buttons.length - 1]!)
    await waitFor(() =>
      expect(onPosted).toHaveBeenCalledWith({ id: 'draft-1', docNo: 'GR-OUT01-1226-0001' }),
    )
  })

  it('blocks leaving with unsaved edits and lets a clean form leave', async () => {
    const user = userEvent.setup()
    const { router } = await renderFormWithLeaveLink()

    await user.click(screen.getByRole('link', { name: 'Leave' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/acme/admin/catalog'))

    cleanup()
    const dirtyView = await renderFormWithLeaveLink()
    await user.type(screen.getByLabelText('Note'), 'unsaved edit')
    await user.click(screen.getByRole('link', { name: 'Leave' }))
    expect(await screen.findByRole('alertdialog')).toBeTruthy()
    expect(dirtyView.router.state.location.pathname).toBe('/acme/admin/stock/documents/receipts/new')
  })

  it('adds several items at once with Add items', async () => {
    const user = userEvent.setup()
    await renderForm()

    await user.click(screen.getByRole('button', { name: 'Add items' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose items' })
    await user.click(await within(dialog).findByText('Susu UHT'))
    await user.click(await within(dialog).findByText('Gula Pasir'))
    await user.click(within(dialog).getByRole('button', { name: 'Add (2)' }))

    const items = screen.getAllByRole('button', { name: 'Item' })
    expect(items).toHaveLength(2)
    expect(items[0]!.textContent).toContain('Susu UHT')
    expect(items[1]!.textContent).toContain('Gula Pasir')
  })

  it('fetches the scanned SKU by id and rejects menu SKUs', async () => {
    const user = userEvent.setup()
    await renderForm()
    const scan = screen.getByLabelText('Scan or type a barcode')

    lookupMock.mockResolvedValueOnce({
      skuId: '00000000-0000-4000-8000-000000000001',
      uomId: '00000000-0000-4000-8000-000000000011',
      uomCode: 'pcs',
      isBase: true,
    })
    await user.type(scan, '8999999999991{Enter}')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Item' }).textContent).toContain('Susu UHT'))

    lookupMock.mockResolvedValueOnce({
      skuId: '00000000-0000-4000-8000-000000000002',
      uomId: '00000000-0000-4000-8000-000000000011',
      uomCode: 'pcs',
      isBase: true,
    })
    await user.type(scan, '8999999999992{Enter}')
    expect(await screen.findByText(/cannot be picked in this document/)).toBeTruthy()
  })
})
