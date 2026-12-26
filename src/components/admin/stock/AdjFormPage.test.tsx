// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pickSkuSingle } from '../../../../tests/helpers/pick-sku'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { fromAdjDetail } from './adj-form-state'
import { AdjFormPage } from './AdjFormPage'
import type { AdjDetailView } from './stock-doc-types'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const SKU_MILK = '00000000-0000-4000-8000-000000000001'
const UOM_ID = '00000000-0000-4000-8000-000000000011'

const DRAFT_DETAIL: AdjDetailView = {
  id: 'adj-1',
  docNo: 'DRAFT-1',
  status: 'DRAFT',
  cancelReason: null,
  outletId: OUTLET_A.id,
  businessDate: '2026-12-01',
  reason: 'RUSAK',
  productionOrderId: null,
  productionDocNo: null,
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

const { saveAdjMock, previewAdjMock, postAdjMock, cancelDocMock, SKU_MILK_H, UOM_ID_H } = vi.hoisted(() => ({
  SKU_MILK_H: '00000000-0000-4000-8000-000000000001',
  UOM_ID_H: '00000000-0000-4000-8000-000000000011',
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
  cancelDocMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { docNo: 'DRAFT-1' } })),
}))

vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: async () => [OUTLET_A],
}))
vi.mock('~/functions/inventory/stock-read.fn', async () => {
  const { makeStockSkuFns } = await import('../../../../tests/helpers/sku-picker-mocks')
  const uoms = [{ uomId: UOM_ID_H, uomCode: 'pcs', factor: '1', isBase: true }]
  return {
    lookupStockBarcodeFn: vi.fn(async () => null),
    ...makeStockSkuFns([
      {
        skuId: SKU_MILK_H,
        skuCode: 'SUSU',
        productName: 'Susu UHT',
        productType: 'RETAIL' as const,
        baseUomId: UOM_ID_H,
        baseUomCode: 'pcs',
        taxable: true,
        uoms,
      },
    ]),
  }
})
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: cancelDocMock,
  saveAdjDraftFn: saveAdjMock,
  previewAdjFn: previewAdjMock,
  postAdjFn: postAdjMock,
  previewMenuWasteFn: vi.fn(async () => ({ ok: true as const, data: [] })),
}))

async function renderPage(
  props: Partial<React.ComponentProps<typeof AdjFormPage>> = {},
  url = '/acme/admin/stock/documents/stock-adjustments/new',
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AdjFormPage
          mode={props.mode ?? 'new'}
          initial={props.initial ?? null}
          draftDocNo={props.draftDocNo ?? null}
          skippedLines={props.skippedLines}
          canViewCost={props.canViewCost ?? true}
          businessType={props.businessType ?? 'RETAIL'}
          back={props.back}
        />
      </ToastProvider>
    </QueryClientProvider>,
    { url },
  )
}

beforeEach(async () => {
  saveAdjMock.mockClear()
  previewAdjMock.mockClear()
  postAdjMock.mockClear()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('AdjFormPage', () => {
  it('replaces URL to .../stock-adjustments/<id>/edit after saving draft in new mode', async () => {
    const user = userEvent.setup()
    const { router } = await renderPage({ mode: 'new' })

    await user.click(await screen.findByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await pickSkuSingle(user, screen.getByRole('button', { name: 'Item' }), 'Susu UHT', 'Choose item')
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '2' } })
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/stock-adjustments/adj-1/edit'),
    )
  })

  it('replaces URL to .../stock-adjustments/<id> on post without showing the unsaved-changes dialog', async () => {
    const user = userEvent.setup()
    const { router } = await renderPage(
      { mode: 'edit', initial: fromAdjDetail(DRAFT_DETAIL), draftDocNo: 'DRAFT-1' },
      '/acme/admin/stock/documents/stock-adjustments/adj-1/edit',
    )

    await user.type(screen.getByLabelText('Note'), ' edited')
    await user.click(screen.getByRole('button', { name: 'Post' }))
    await screen.findByText('Post this stock adjustment?')
    expect(screen.queryByText('Leave without saving?')).toBeNull()

    const dialogButtons = screen.getAllByRole('button', { name: 'Post' })
    await user.click(dialogButtons[dialogButtons.length - 1]!)
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/stock-adjustments/adj-1'),
    )
    expect(screen.queryByText('Leave without saving?')).toBeNull()
  })

  it('shows skipped-lines toast once when skippedLines > 0', async () => {
    await renderPage({ mode: 'new', skippedLines: 2 })
    expect((await screen.findAllByText(/2 line\(s\) skipped because the product is inactive\./)).length).toBe(1)
  })
})
