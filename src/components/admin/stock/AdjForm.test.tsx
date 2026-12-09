// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import type { BusinessType } from '~/lib/business-type'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { fromAdjDetail } from './adj-form-state'
import { AdjForm } from './AdjForm'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const SKU_MILK = '00000000-0000-4000-8000-000000000001'
const SKU_MENU = '00000000-0000-4000-8000-000000000003'
const UOM_ID = '00000000-0000-4000-8000-000000000011'

const { previewMenuWasteMock, saveAdjMock, previewAdjMock, postAdjMock, cancelDocMock } = vi.hoisted(() => ({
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

vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: async () => [OUTLET_A],
}))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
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

async function renderForm(
  props: Partial<React.ComponentProps<typeof AdjForm>> & { businessType?: BusinessType } = {},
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
        <AdjForm
          initial={null}
          canViewCost
          businessType={props.businessType ?? 'BOTH'}
          {...callbacks}
          {...props}
        />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { ...view, ...callbacks }
}

beforeEach(async () => {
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

describe('AdjForm', () => {
  it('toggles direction segmented only for LAINNYA and hides Discard menu item on RETAIL tenants', async () => {
    const user = userEvent.setup()
    await renderForm({ businessType: 'RETAIL' })

    expect(screen.queryByRole('button', { name: 'Discard menu item' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'In' })).toBeNull()

    await user.click(screen.getByRole('combobox', { name: 'Reason' }))
    await user.click(await screen.findByRole('option', { name: 'Other' }))
    expect(screen.getByRole('radio', { name: 'In' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Out' })).toBeTruthy()
  })

  it('adds ingredients from menu waste dialog and posts via preview', async () => {
    const user = userEvent.setup()
    const { onPosted } = await renderForm({ businessType: 'BOTH' })

    await user.click(await screen.findByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))

    await user.click(screen.getByRole('button', { name: 'Discard menu item' }))
    fireEvent.change(screen.getByLabelText('Portions'), { target: { value: '2' } })
    await user.click(screen.getByRole('button', { name: 'Add ingredients' }))

    await waitFor(() => expect(previewMenuWasteMock).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/from Kopi Aren/)).toBeTruthy()

    expect(screen.queryByRole('button', { name: 'Post' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await user.click(await screen.findByRole('button', { name: 'Post' }))
    await waitFor(() => expect(previewAdjMock).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Post this stock adjustment?')).toBeTruthy()

    const dialogButtons = screen.getAllByRole('button', { name: 'Post' })
    await user.click(dialogButtons[dialogButtons.length - 1]!)
    await waitFor(() => expect(postAdjMock).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(onPosted).toHaveBeenCalledWith({ id: 'adj-1', docNo: 'ADJ-OUT01-1226-0001' }),
    )
  })

  it('cancels a saved ADJ draft and hides Cancel draft on an unsaved form', async () => {
    const user = userEvent.setup()
    await renderForm({ businessType: 'RETAIL' })
    expect(screen.queryByRole('button', { name: 'Cancel draft' })).toBeNull()

    cleanup()
    const draftDetail = {
      id: 'adj-draft',
      docNo: 'DRAFT-ADJ',
      status: 'DRAFT' as const,
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      reason: 'RUSAK' as const,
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
          direction: 'OUT' as const,
          qty: '2',
          qtyBase: '2',
          fromMenuSkuId: null,
          fromMenuPortions: null,
          valueDelta: null,
        },
      ],
    }
    const { onCanceled } = await renderForm({
      businessType: 'RETAIL',
      initial: fromAdjDetail(draftDetail),
      draftDocNo: 'DRAFT-ADJ',
    })

    await user.click(await screen.findByRole('button', { name: 'Cancel draft' }))
    await user.type(await screen.findByLabelText('Reason for canceling'), 'miscounted')
    await user.click(screen.getAllByRole('button', { name: 'Cancel draft' }).at(-1)!)

    await waitFor(() =>
      expect(cancelDocMock).toHaveBeenCalledWith({
        data: { kind: 'ADJ', id: 'adj-draft', reason: 'miscounted' },
      }),
    )
    await waitFor(() => expect(onCanceled).toHaveBeenCalledTimes(1))
  })

  it('keeps the item of a draft line whose SKU was deactivated', async () => {
    const deactivatedDetail = {
      id: 'adj-old',
      docNo: 'DRAFT-ADJ-OLD',
      status: 'DRAFT' as const,
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      reason: 'RUSAK' as const,
      note: null,
      totalValueDelta: null,
      lines: [
        {
          id: 'l1',
          lineNo: 1,
          skuId: 'sku-retired',
          skuCode: 'OLD-MILK',
          productName: 'Retired Milk',
          uomId: UOM_ID,
          uomCode: 'pcs',
          direction: 'OUT' as const,
          qty: '2',
          qtyBase: '2',
          fromMenuSkuId: null,
          fromMenuPortions: null,
          valueDelta: null,
        },
      ],
    }

    await renderForm({
      businessType: 'RETAIL',
      initial: fromAdjDetail(deactivatedDetail),
      draftDocNo: 'DRAFT-ADJ-OLD',
    })
    expect(await screen.findByText('OLD-MILK — Retired Milk')).toBeTruthy()
  })
})
