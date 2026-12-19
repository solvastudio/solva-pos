// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { CostPriceDialog } from './CostPriceDialog'

const SKU = '00000000-0000-4000-8000-000000000001'
const UOM = '00000000-0000-4000-8000-000000000011'

const { fillMock } = vi.hoisted(() => ({
  fillMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { filled: 1 } })),
}))

// The item is inactive, so it is not among the options.
vi.mock('~/functions/inventory/stock-read.fn', () => ({ getSkuOptionsByIdsFn: async () => [] }))
vi.mock('~/functions/inventory/stock-write.fn', () => ({ fillCostFn: fillMock, correctCostFillFn: vi.fn() }))

afterEach(() => {
  cleanup()
})

describe('CostPriceDialog', () => {
  it('saves the price of an inactive item in its base unit', async () => {
    await changeLocale('en-US')
    const user = userEvent.setup()
    const row = {
      skuId: SKU,
      skuCode: 'SABUN',
      productName: 'Sabun',
      baseUomId: UOM,
      baseUomCode: 'pcs',
      outletId: '00000000-0000-4000-8000-000000000021',
      outletName: 'Outlet A',
      qty: '10',
      uncostedOutQty: '0',
    }
    await renderWithRouter(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <CostPriceDialog target={{ mode: 'fill', row }} unknownRows={[row]} onClose={() => {}} />
        </ToastProvider>
      </QueryClientProvider>,
    )

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '5000' } })
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(fillMock).toHaveBeenCalledTimes(1))
    expect(fillMock.mock.calls[0]![0]).toMatchObject({ data: { skuId: SKU, uomId: UOM, unitPrice: 5000 } })
  })
})
