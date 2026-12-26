// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { grLineNetStatesQueryOptions } from '~/queries/stock.queries'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { fromGraDetail } from './gra-form-state'
import { GraFormPage } from './GraFormPage'
import type { GraDetailView } from './stock-doc-types'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const GR_ID = '00000000-0000-4000-8000-000000000101'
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
    conversionFactor: '1',
    taxable: true,
    qty: '10',
    qtyBonus: '0',
    qtyBase: '10',
    netQtyBase: '10',
    netCostValue: 100000,
    netPpn: 11000,
  },
]

const DRAFT_DETAIL: GraDetailView = {
  id: 'gra-1',
  docNo: 'DRAFT-1',
  status: 'DRAFT',
  cancelReason: null,
  outletId: OUTLET_A.id,
  businessDate: '2026-12-01',
  goodsReceiptId: GR_ID,
  grDocNo: 'GR-OUT01-1226-0003',
  reason: 'BIAYA_SUSULAN',
  isPkp: false,
  note: 'Old note',
  totalCostDelta: 10000,
  totalPpnDelta: 0,
  lines: [
    {
      id: 'l1',
      lineNo: 1,
      grLineId: 'grl-1',
      skuId: SKU_1,
      skuCode: 'SKU-1',
      productName: 'Item',
      uomId: UOM_ID,
      qtyDelta: '0',
      qtyBonusDelta: '0',
      qtyMode: null,
      valueDelta: 10000,
      ppnDelta: 0,
      costDelta: null,
      stockValueDelta: null,
      cogsDelta: null,
    },
  ],
}

const { listGrMock, getGrMock, netStatesMock, saveGraMock, previewGraMock, postGraMock, cancelDocMock } = vi.hoisted(() => ({
  listGrMock: vi.fn(async () => [] as unknown[]),
  getGrMock: vi.fn(async () => ({ isPkp: false, supplierIsPkp: true })),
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
  cancelDocMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { docNo: 'DRAFT-1' } })),
}))

vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listGrFn: listGrMock,
  getGrFn: getGrMock,
  listGrLineNetStatesFn: netStatesMock,
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: cancelDocMock,
  saveGraDraftFn: saveGraMock,
  previewGraFn: previewGraMock,
  postGraFn: postGraMock,
}))

async function renderPage(
  props: Partial<React.ComponentProps<typeof GraFormPage>> = {},
  url = '/acme/admin/stock/documents/gr-adjustments/new',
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
        <GraFormPage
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
  netStatesMock.mockResolvedValue(NET_STATES)
  saveGraMock.mockClear()
  previewGraMock.mockClear()
  postGraMock.mockClear()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('GraFormPage', () => {
  it('replaces URL to .../gr-adjustments/<id>/edit after saving draft in new mode', async () => {
    const user = userEvent.setup()
    const { router } = await renderPage({ mode: 'new' })

    await user.click(await screen.findByRole('combobox', { name: 'Goods receipt' }))
    await user.click(await screen.findByRole('option', { name: /GR-OUT01-1226-0003/ }))
    const amountInput = await screen.findByLabelText('Δ Amount SUSU — Susu UHT')
    fireEvent.change(amountInput, { target: { value: '5000' } })
    fireEvent.blur(amountInput)

    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/gr-adjustments/gra-1/edit'),
    )
  })

  it('replaces URL to .../gr-adjustments/<id> on post without showing the unsaved-changes dialog', async () => {
    const user = userEvent.setup()
    const { router } = await renderPage(
      { mode: 'edit', initial: fromGraDetail(DRAFT_DETAIL, NET_STATES), draftDocNo: 'DRAFT-1' },
      '/acme/admin/stock/documents/gr-adjustments/gra-1/edit',
    )

    await user.type(screen.getByLabelText('Note'), ' edited')
    await user.click(screen.getByRole('button', { name: 'Post' }))
    await screen.findByText('Post this GR adjustment?')
    expect(screen.queryByText('Leave without saving?')).toBeNull()

    const dialogButtons = screen.getAllByRole('button', { name: 'Post' })
    await user.click(dialogButtons[dialogButtons.length - 1]!)
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/gr-adjustments/gra-1'),
    )
    expect(screen.queryByText('Leave without saving?')).toBeNull()
  })

  it('preselects the goods receipt when goodsReceiptId is provided', async () => {
    await renderPage({ mode: 'new', goodsReceiptId: GR_ID })
    expect(await screen.findByText(/SUSU — Susu UHT/)).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Goods receipt' }).textContent).toContain('GR-OUT01-1226-0003')
  })

  it('copies a CANCELED GRA into an unsaved form without note', async () => {
    await renderPage({
      mode: 'new',
      copyDetail: { ...DRAFT_DETAIL, status: 'CANCELED', cancelReason: 'dup', note: 'Should clear' },
    })

    expect(await screen.findByText(/SUSU — Susu UHT/)).toBeTruthy()
    expect((screen.getByLabelText('Note') as HTMLInputElement).value).toBe('')
  })
})
