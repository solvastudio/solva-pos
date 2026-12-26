// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { grLineNetStatesQueryOptions } from '~/queries/stock.queries'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { fromGrrDetail } from './grr-form-state'
import { GrrFormPage } from './GrrFormPage'
import type { GrrDetailView } from './stock-doc-types'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const SUPPLIER_UMUM = {
  id: '00000000-0000-4000-8000-000000000031',
  name: 'Umum',
  contact: null,
  active: true,
  isSystem: true,
  isPkp: false,
}
const GR_PKP = '00000000-0000-4000-8000-000000000101'
const SKU_1 = '00000000-0000-4000-8000-000000000001'
const UOM_ID = '00000000-0000-4000-8000-000000000011'

const NET_STATES = [
  {
    grLineId: 'grl-1',
    lineNo: 1,
    skuId: SKU_1,
    skuCode: 'SUSU',
    productName: 'Susu UHT',
    uomId: UOM_ID,
    uomCode: 'pcs',
    baseUomCode: 'pcs',
    conversionFactor: '1',
    taxable: true,
    qty: '100',
    qtyBonus: '0',
    qtyBase: '100',
    netQtyBase: '60',
    netCostValue: 110000,
    netPpn: 11000,
  },
]

const DRAFT_DETAIL: GrrDetailView = {
  id: 'grr-1',
  docNo: 'DRAFT-1',
  status: 'DRAFT',
  cancelReason: null,
  outletId: OUTLET_A.id,
  businessDate: '2026-12-01',
  goodsReceiptId: GR_PKP,
  grDocNo: 'GR-OUT01-1226-0007',
  supplierId: SUPPLIER_UMUM.id,
  isPkp: true,
  ppnAmount: 0,
  note: null,
  totalValue: 0,
  lines: [
    {
      id: 'l1',
      lineNo: 1,
      grLineId: 'grl-1',
      skuId: SKU_1,
      skuCode: 'SKU-1',
      productName: 'Item',
      uomId: UOM_ID,
      qty: '5',
      qtyBase: '5',
      ppnAlloc: 0,
      costValue: null,
      stockValueDelta: null,
      cogsDelta: null,
    },
  ],
}

const { listGrMock, getGrMock, netStatesMock, saveGrrMock, previewGrrMock, postGrrMock, cancelDocMock } = vi.hoisted(() => ({
  listGrMock: vi.fn(async () => [] as unknown[]),
  getGrMock: vi.fn(async () => ({ isPkp: true, supplierIsPkp: true, supplierId: SUPPLIER_UMUM.id })),
  netStatesMock: vi.fn(async () => [] as unknown[]),
  saveGrrMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'grr-1', docNo: 'DRAFT-1', ppnAmount: 2200 } })),
  previewGrrMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: {
      id: 'grr-1',
      docNo: 'DRAFT-1',
      totalValue: 22000,
      ppnAmount: 2200,
      lines: [{ lineId: 'grrl-1', lineNo: 1, costValue: 22000, stockValueDelta: -22000, cogsDelta: 0 }],
      applied: false,
    },
  })),
  postGrrMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: {
      id: 'grr-1',
      docNo: 'GRR-OUT01-1226-0001',
      totalValue: 22000,
      ppnAmount: 2200,
      lines: [{ lineId: 'grrl-1', lineNo: 1, costValue: 22000, stockValueDelta: -22000, cogsDelta: 0 }],
      applied: true,
    },
  })),
  cancelDocMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { docNo: 'DRAFT-1' } })),
}))

vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listGrFn: listGrMock,
  getGrFn: getGrMock,
  listGrLineNetStatesFn: netStatesMock,
  listSuppliersFn: async () => [SUPPLIER_UMUM],
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: cancelDocMock,
  saveGrrDraftFn: saveGrrMock,
  previewGrrFn: previewGrrMock,
  postGrrFn: postGrrMock,
}))

async function renderPage(
  props: Partial<React.ComponentProps<typeof GrrFormPage>> = {},
  url = '/acme/admin/stock/documents/purchase-returns/new',
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  if (props.copyDetail) {
    await client.ensureQueryData(grLineNetStatesQueryOptions('acme', props.copyDetail.goodsReceiptId))
  }
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <GrrFormPage
          mode={props.mode ?? 'new'}
          initial={props.initial ?? null}
          draftDocNo={props.draftDocNo ?? null}
          copyDetail={props.copyDetail}
          goodsReceiptId={props.goodsReceiptId}
          canViewCost={props.canViewCost ?? true}
          back={props.back}
        />
      </ToastProvider>
    </QueryClientProvider>,
    { url },
  )
}

beforeEach(async () => {
  listGrMock.mockResolvedValue([
    {
      id: GR_PKP,
      docNo: 'GR-OUT01-1226-0007',
      status: 'POSTED',
      outletId: OUTLET_A.id,
      businessDate: '2026-11-28',
      supplierId: SUPPLIER_UMUM.id,
      supplierRef: 'FAK-007',
      noInvoiceReason: null,
      invoiceTotal: 121000,
      totalValue: 110000,
    },
  ])
  netStatesMock.mockResolvedValue(NET_STATES)
  saveGrrMock.mockClear()
  previewGrrMock.mockClear()
  postGrrMock.mockClear()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('GrrFormPage', () => {
  it('replaces URL to .../purchase-returns/<id>/edit after saving draft in new mode', async () => {
    const user = userEvent.setup()
    const { router } = await renderPage({ mode: 'new' })

    await user.click(await screen.findByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0007/ }))
    fireEvent.change(await screen.findByLabelText('Return qty'), { target: { value: '20' } })
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/purchase-returns/grr-1/edit'),
    )
  })

  it('replaces URL to .../purchase-returns/<id> on post without showing the unsaved-changes dialog', async () => {
    const user = userEvent.setup()
    const { router } = await renderPage(
      { mode: 'edit', initial: fromGrrDetail(DRAFT_DETAIL, NET_STATES), draftDocNo: 'DRAFT-1' },
      '/acme/admin/stock/documents/purchase-returns/grr-1/edit',
    )

    await user.type(screen.getByLabelText('Note'), ' edited')
    await user.click(screen.getByRole('button', { name: 'Post' }))
    await screen.findByText('Post this purchase return?')
    expect(screen.queryByText('Leave without saving?')).toBeNull()

    const dialogButtons = screen.getAllByRole('button', { name: 'Post' })
    await user.click(dialogButtons[dialogButtons.length - 1]!)
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/purchase-returns/grr-1'),
    )
    expect(screen.queryByText('Leave without saving?')).toBeNull()
  })

  it('preselects the goods receipt when goodsReceiptId is provided', async () => {
    await renderPage({ mode: 'new', goodsReceiptId: GR_PKP })
    expect(await screen.findByText(/SUSU — Susu UHT/)).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Goods receipt' }).textContent).toContain('GR-OUT01-1226-0007')
  })
})
