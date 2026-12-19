// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { stockSkusByIdsQueryOptions } from '~/queries/stock.queries'
import { pickSkuSingle } from '../../../../tests/helpers/pick-sku'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { TransferFormPage } from './TransferFormPage'

const OUTLET_A = { id: 'o-a', code: 'OUT01', name: 'Outlet A', legalEntityId: 'le-1' }
const OUTLET_B = { id: 'o-b', code: 'OUT02', name: 'Outlet B', legalEntityId: 'le-1' }

const { optionsMock, destinationsMock, saveDraftMock } = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  destinationsMock: vi.fn(async () => [] as unknown[]),
  saveDraftMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'trf-draft-1', docNo: 'DRAFT' } })),
}))

vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', async () => {
  const { makeStockSkuFns } = await import('../../../../tests/helpers/sku-picker-mocks')
  return {
    listTransferDestinationsFn: destinationsMock,
    lookupStockBarcodeFn: async () => null,
    ...makeStockSkuFns([
      {
        skuId: 'sku-1',
        skuCode: 'SUSU',
        productName: 'Susu UHT',
        productType: 'RETAIL',
        baseUomId: 'u-pcs',
        baseUomCode: 'pcs',
        taxable: true,
        uoms: [{ uomId: 'u-pcs', uomCode: 'pcs', factor: '1', isBase: true }],
      },
    ]),
  }
})
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  saveTransferDraftFn: saveDraftMock,
}))

async function renderPage(
  props: Partial<React.ComponentProps<typeof TransferFormPage>> = {},
  extraLeaveLink = false,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  if (props.copySource) {
    await client.ensureQueryData(stockSkusByIdsQueryOptions('acme', [...new Set(props.copySource.lines.map((l) => l.skuId))]))
  }
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <>
          {extraLeaveLink ? <TenantPathLink path="/admin/catalog">Leave</TenantPathLink> : null}
          <TransferFormPage copySource={props.copySource} back={props.back} />
        </>
      </ToastProvider>
    </QueryClientProvider>,
    { url: '/acme/admin/stock/documents/transfers/new' },
  )
}

beforeEach(async () => {
  optionsMock.mockResolvedValue([OUTLET_A])
  destinationsMock.mockResolvedValue([OUTLET_A, OUTLET_B])
  saveDraftMock.mockClear()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('TransferFormPage', () => {
  it('prefills the form from the copied transfer', async () => {
    await renderPage({
      copySource: {
        fromOutletId: 'o-a',
        toOutletId: 'o-b',
        lines: [{ skuId: 'sku-1', uomId: 'u-pcs', uomCode: 'pcs', qtyInput: '4' }],
      },
    })

    await waitFor(() => expect((screen.getByLabelText('Qty') as HTMLInputElement).value).toBe('4'))
  })

  it('replaces URL to .../transfers/<id> on Save draft without triggering the unsaved-changes dialog', async () => {
    const user = userEvent.setup()
    const { router } = await renderPage()

    await user.click(await screen.findByRole('combobox', { name: 'From outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await user.click(screen.getByRole('combobox', { name: 'To outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet B' }))
    await pickSkuSingle(user, screen.getByRole('button', { name: 'Item' }), 'Susu UHT', 'Choose item')
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '3' } })

    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/transfers/trf-draft-1'),
    )
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('navigates on Cancel without back and blocks navigation when dirty', async () => {
    const user = userEvent.setup()
    const clean = await renderPage()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(clean.router.state.location.pathname).toBe('/acme/admin/stock/documents/transfers'))

    cleanup()
    const dirtyView = await renderPage({}, true)
    await user.type(screen.getByLabelText('Qty'), '5')
    await user.click(screen.getByRole('link', { name: 'Leave' }))
    expect(await screen.findByRole('alertdialog')).toBeTruthy()
    expect(dirtyView.router.state.location.pathname).toBe('/acme/admin/stock/documents/transfers/new')
  })
})
