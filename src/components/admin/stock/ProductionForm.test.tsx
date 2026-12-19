// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { emptyProductionForm, type ProductionFormState } from './production-form-state'
import { ProductionBomFormPage } from './ProductionBomFormPage'
import { ProductionForm } from './ProductionForm'

const OUTLET = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }

const { saveDraftMock, previewMock, postMock, saveBomMock } = vi.hoisted(() => ({
  saveDraftMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'po-1', docNo: 'DRAFT-1' } })),
  previewMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: { id: 'po-1', docNo: 'DRAFT-1', totalInputValue: 24000, unitCost: 3000, lines: [], applied: false },
  })),
  postMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: { id: 'po-1', docNo: 'PRD-OUT01-1226-0001', totalInputValue: 24000, unitCost: 3000, lines: [], applied: true },
  })),
  saveBomMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'bom-1' } })),
}))

vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: async () => [OUTLET] }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listProductionBomsFn: async () => [],
  getProductionBomFn: async () => null,
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: vi.fn(),
  saveProductionDraftFn: saveDraftMock,
  previewProductionFn: previewMock,
  postProductionFn: postMock,
  saveProductionBomFn: saveBomMock,
}))

async function renderWithProviders(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  )
}

const callbacks = () => ({ onSaved: vi.fn(), onPosted: vi.fn(), onClose: vi.fn(), onCanceled: vi.fn() })

const filled: ProductionFormState = {
  ...emptyProductionForm(),
  outletId: OUTLET.id,
  outputSkuId: 'sku-dough',
  outputSkuCode: 'ADON',
  outputName: 'Adonan',
  outputUomCode: 'pcs',
  outputQty: '8',
  lines: [
    {
      key: 'l1',
      skuId: 'sku-flour',
      skuCode: 'TPG',
      productName: 'Tepung',
      baseUomCode: 'g',
      qty: '1000',
      bomQty: null,
      edited: true,
    },
  ],
}

beforeEach(async () => {
  saveDraftMock.mockClear()
  previewMock.mockClear()
  postMock.mockClear()
  saveBomMock.mockClear()
  await changeLocale('en-US')
})

afterEach(cleanup)

describe('ProductionForm', () => {
  it('shows field errors instead of saving an empty document', async () => {
    const user = userEvent.setup()
    await renderWithProviders(<ProductionForm initial={null} canViewCost {...callbacks()} />)

    await user.click(await screen.findByRole('button', { name: 'Save draft' }))
    expect(saveDraftMock).not.toHaveBeenCalled()
    expect(await screen.findByText("The document must have at least one line.")).toBeTruthy()
    expect(screen.getByText("Quantity must be greater than zero.")).toBeTruthy()
  })

  it('saves, previews and posts a filled document', async () => {
    const user = userEvent.setup()
    const cb = callbacks()
    await renderWithProviders(
      <ProductionForm initial={{ ...filled, id: 'po-1' }} draftDocNo="DRAFT-1" canViewCost {...cb} />,
    )

    await user.click(await screen.findByRole('button', { name: 'Post production' }))
    await waitFor(() => expect(previewMock).toHaveBeenCalledTimes(1))
    expect(saveDraftMock).toHaveBeenCalledWith({
      data: expect.objectContaining({
        outputQty: '8',
        lines: [{ skuId: 'sku-flour', qty: '1000', stdQty: null }],
      }),
    })
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('24,000')

    const buttons = dialog.querySelectorAll('button')
    await user.click(buttons[buttons.length - 1]!)
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(cb.onPosted).toHaveBeenCalledWith({ id: 'po-1', docNo: 'PRD-OUT01-1226-0001' }),
    )
  })
})

describe('ProductionBomFormPage', () => {
  it('shows field errors instead of saving an empty recipe', async () => {
    const user = userEvent.setup()
    await renderWithProviders(<ProductionBomFormPage back={undefined} />)

    await user.click(await screen.findByRole('button', { name: 'Save' }))
    expect(saveBomMock).not.toHaveBeenCalled()
    expect(await screen.findByText("Choose the output item.")).toBeTruthy()
    expect(screen.getByText("The standard yield must be more than 0.")).toBeTruthy()
    expect(screen.getByText("Add at least one ingredient.")).toBeTruthy()
  })
})
