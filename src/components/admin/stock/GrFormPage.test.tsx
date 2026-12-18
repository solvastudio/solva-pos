// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pickSkuSingle } from '../../../../tests/helpers/pick-sku'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { stockSkusByIdsQueryOptions, stockSuppliersQueryOptions } from '~/queries/stock.queries'
import { fromGrDetail } from './gr-form-state'
import { GrFormPage } from './GrFormPage'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const SUPPLIER_UMUM = {
  id: '00000000-0000-4000-8000-000000000031',
  name: 'Umum',
  contact: null,
  active: true,
  isSystem: true,
  isPkp: false,
}

const { optionsMock, suppliersMock, outletCtxMock, saveDraftMock, postGrMock, cancelDocMock } = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  suppliersMock: vi.fn(async () => [] as unknown[]),
  outletCtxMock: vi.fn(async () => ({ isPkp: false, today: '2026-12-08', ppnRate: '11' as string | null })),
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
  const PCS = '00000000-0000-4000-8000-000000000011'
  return {
    getGrOutletContextFn: outletCtxMock,
    listSuppliersFn: suppliersMock,
    lookupStockBarcodeFn: async () => null,
    ...makeStockSkuFns([
      {
        skuId: '00000000-0000-4000-8000-000000000001',
        skuCode: 'SUSU',
        productName: 'Susu UHT',
        productType: 'RETAIL',
        baseUomId: PCS,
        baseUomCode: 'pcs',
        taxable: true,
        uoms: [{ uomId: PCS, uomCode: 'pcs', factor: '1', isBase: true }],
      },
    ]),
  }
})
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: cancelDocMock,
  postGrFn: postGrMock,
  saveGrDraftFn: saveDraftMock,
}))

const DRAFT_DETAIL = {
  id: 'draft-1',
  docNo: 'DRAFT-1',
  outletId: OUTLET_A.id,
  supplierId: SUPPLIER_UMUM.id,
  supplierRef: 'FAK-100',
  noInvoiceReason: null,
  supplierInvoiceDate: '2026-12-01',
  note: 'Old note',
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
      qty: '3',
      qtyBonus: '0',
      unitCost: 5000,
      lineValueInput: null,
      lineValue: 15000,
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

async function renderFormPage(
  props: Partial<React.ComponentProps<typeof GrFormPage>> = {},
  url = '/acme/admin/stock/documents/receipts/new',
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  if (props.copyDetail) {
    await Promise.all([
      client.ensureQueryData(
        stockSkusByIdsQueryOptions('acme', [...new Set(props.copyDetail.lines.map((l) => l.skuId))]),
      ),
      client.ensureQueryData(stockSuppliersQueryOptions('acme', true)),
    ])
  }
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <GrFormPage
          mode={props.mode ?? 'new'}
          initial={props.initial ?? null}
          draftDocNo={props.draftDocNo ?? null}
          copyDetail={props.copyDetail}
          canViewCost={props.canViewCost ?? true}
          back={props.back}
        />
      </ToastProvider>
    </QueryClientProvider>,
    { url },
  )
}

beforeEach(async () => {
  optionsMock.mockResolvedValue([OUTLET_A])
  suppliersMock.mockResolvedValue([SUPPLIER_UMUM])
  outletCtxMock.mockResolvedValue({ isPkp: false, today: '2026-12-08', ppnRate: '11' })
  saveDraftMock.mockClear()
  postGrMock.mockClear()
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

describe('GrFormPage', () => {
  it('moves new mode to edit URL and passes server warnings in router state on Save draft', async () => {
    const warnings = [{ key: 'admin.stock.warn.duplicateInvoice', params: { docNo: 'GR-9' } }]
    saveDraftMock.mockResolvedValue({ ok: true, data: { id: 'draft-1', docNo: 'DRAFT-1', warnings } })
    const user = userEvent.setup()
    const { router } = await renderFormPage({ mode: 'new' })

    await user.click(await screen.findByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await pickSkuSingle(user, screen.getByRole('button', { name: 'Item' }), 'Susu UHT', 'Choose item')
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '2' } })
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/receipts/draft-1/edit'),
    )
    expect(router.state.location.state.stockWarnings).toEqual(warnings)
  })

  it('keeps URL unchanged in edit mode on Save draft', async () => {
    const user = userEvent.setup()
    const { router } = await renderFormPage(
      { mode: 'edit', initial: fromGrDetail(DRAFT_DETAIL), draftDocNo: 'DRAFT-1' },
      '/acme/admin/stock/documents/receipts/draft-1/edit',
    )

    await user.type(screen.getByLabelText('Note'), ' updated')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(saveDraftMock).toHaveBeenCalledTimes(1))
    expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/receipts/draft-1/edit')
  })

  it('replaces URL to detail on Post without showing the unsaved-changes dialog after editing', async () => {
    const user = userEvent.setup()
    const { router } = await renderFormPage(
      { mode: 'edit', initial: fromGrDetail(DRAFT_DETAIL), draftDocNo: 'DRAFT-1' },
      '/acme/admin/stock/documents/receipts/draft-1/edit',
    )

    await user.type(screen.getByLabelText('Note'), ' dirty')
    await user.click(screen.getByRole('button', { name: 'Post receipt' }))
    const postDialog = await screen.findByRole('dialog')
    expect(screen.queryByText('Leave without saving?')).toBeNull()
    const btns = postDialog.querySelectorAll('button')
    await user.click(btns[btns.length - 1]!)

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/receipts/draft-1'),
    )
    expect(screen.queryByText('Leave without saving?')).toBeNull()
  })

  it('navigates on Cancel to list fallback or validated ?back target', async () => {
    const user = userEvent.setup()
    const withoutBack = await renderFormPage({ mode: 'new' })
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(withoutBack.router.state.location.pathname).toBe('/acme/admin/stock/documents/receipts'),
    )

    cleanup()
    const backUrl = '/acme/admin/stock/documents/receipts?page=2'
    const withBack = await renderFormPage({ mode: 'new', back: backUrl })
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(withBack.router.state.location.pathname).toBe('/acme/admin/stock/documents/receipts'))
    expect(withBack.router.state.location.search).toMatchObject({ page: '2' })
  })

  it('prefills copyDetail without invoice/note and toasts when inactive SKUs are skipped', async () => {
    await renderFormPage({
      mode: 'new',
      copyDetail: {
        ...DRAFT_DETAIL,
        lines: [
          ...DRAFT_DETAIL.lines,
          {
            skuId: '00000000-0000-4000-8000-000000000999',
            skuCode: 'OLD',
            productName: 'Old SKU',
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
      },
    })

    expect(((await screen.findByLabelText('Invoice no.')) as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('Note') as HTMLInputElement).value).toBe('')
    expect(screen.getAllByRole('button', { name: 'Item' })[0]!.textContent).toContain('Susu UHT')
    expect(await screen.findByText(/1 line\(s\) skipped because the product is inactive\./)).toBeTruthy()
  })
})
