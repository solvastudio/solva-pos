// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import { LabelPrintPanel } from './LabelPrintPanel'

const { listRowsMock } = vi.hoisted(() => ({ listRowsMock: vi.fn() }))

vi.mock('~/functions/catalog/catalog-read.fn', () => ({ listLabelRowsFn: listRowsMock }))
vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: vi.fn(async () => [{ id: 'o1', code: 'OUTA', name: 'Outlet A' }]),
}))

afterEach(cleanup)

describe('LabelPrintPanel', () => {
  it('keeps the rows on screen, with quantities locked, while a search loads', async () => {
    await changeLocale('en-US')
    listRowsMock.mockImplementation(({ data }: { data: { search?: string } }) =>
      data.search
        ? new Promise(() => {})
        : Promise.resolve([
            {
              skuUomId: 'su1',
              skuCode: 'SABUN',
              productName: 'Sabun',
              variantLabel: null,
              uomCode: 'pcs',
              price: 5000,
              barcode: '8991001000002',
            },
          ]),
    )
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <LabelPrintPanel tenantSlug="acme" />
      </QueryClientProvider>,
    )
    const qty = () => screen.getAllByRole('spinbutton')[0] as HTMLInputElement
    await screen.findAllByRole('spinbutton')

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zz' } })

    await waitFor(() => expect(qty().disabled).toBe(true))
    expect(screen.queryAllByText('8991001000002').length).toBeGreaterThanOrEqual(1)
  })
})
