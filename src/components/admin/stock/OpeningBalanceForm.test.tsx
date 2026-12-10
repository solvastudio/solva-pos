// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { OpeningBalanceForm } from './OpeningBalanceForm'

const OUTLET = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const SKU = '00000000-0000-4000-8000-000000000001'
const UOM = '00000000-0000-4000-8000-000000000011'

vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: async () => [OUTLET] }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listSkuOptionsFn: async () => [
    {
      skuId: SKU,
      skuCode: 'SABUN',
      productName: 'Sabun',
      productType: 'RETAIL' as const,
      baseUomId: UOM,
      baseUomCode: 'pcs',
      taxable: true,
      uoms: [{ uomId: UOM, uomCode: 'pcs', factor: '1', isBase: true }],
    },
  ],
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  parseOpeningCsvFn: vi.fn(),
  postOpeningFn: vi.fn(),
  // 10 recorded without a cost, 10 counted, price typed: nothing to add.
  previewOpeningFn: async () => ({
    ok: true as const,
    data: {
      applied: false,
      unsyncedDevices: [],
      lines: [
        {
          skuId: SKU,
          uomId: UOM,
          label: 'Sabun',
          baseUomCode: 'pcs',
          recordedQty: '10',
          physicalQty: '10',
          addedQty: '0',
          oldUnpricedQty: '10',
          value: 0,
          basis: 'PRICE' as const,
          errorKey: 'admin.stock.err.openingNotMore',
        },
      ],
    },
  }),
}))

afterEach(() => {
  cleanup()
})

describe('OpeningBalanceForm', () => {
  it('links the price hint to the cost price tab, in a new tab', async () => {
    await changeLocale('en-US')
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    await renderWithRouter(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <OpeningBalanceForm />
        </ToastProvider>
      </QueryClientProvider>,
    )

    const link = await screen.findByRole('link', { name: 'Needs Attention' })
    expect(link.getAttribute('href')).toBe('/acme/admin/attention?tab=costs')
    // A new tab, so the rows typed here are not lost.
    expect(link.getAttribute('target')).toBe('_blank')
  })

  it('shows the line error when a priced line adds nothing to unpriced stock', async () => {
    await changeLocale('en-US')
    const user = userEvent.setup()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    await renderWithRouter(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <OpeningBalanceForm />
        </ToastProvider>
      </QueryClientProvider>,
    )

    await user.click(await screen.findByRole('combobox', { name: 'Outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await user.click(screen.getAllByRole('combobox')[1]!)
    await user.click(await screen.findByRole('option', { name: /SABUN/ }))
    const [qty, price] = screen.getAllByRole('textbox')
    fireEvent.change(qty!, { target: { value: '10' } })
    fireEvent.change(price!, { target: { value: '5000' } })
    await user.click(screen.getByRole('button', { name: /check/i }))

    expect(await screen.findByText(/stocktake/i)).toBeTruthy()
  })
})
