// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { TransfersTab } from './TransfersTab'

const OUTLET_A = { id: 'o-a', code: 'OUT01', name: 'Outlet A', legalEntityId: 'le-1' }
const OUTLET_B = { id: 'o-b', code: 'OUT02', name: 'Outlet B', legalEntityId: 'le-1' }
const OUTLET_C = { id: 'o-c', code: 'OUT03', name: 'Outlet C', legalEntityId: 'le-2' }

const { optionsMock, destinationsMock, transfersMock, lookupMock, saveDraftMock, sendMock, receiveMock } = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  destinationsMock: vi.fn(async () => [] as unknown[]),
  transfersMock: vi.fn(async () => [] as unknown[]),
  lookupMock: vi.fn(async (_arg?: unknown) => null as unknown),
  saveDraftMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'trf-draft-1', docNo: 'DRAFT' } })),
  sendMock: vi.fn(async (_arg?: unknown): Promise<unknown> => ({ ok: true as const, data: { docNo: 'TRF-NEW' } })),
  receiveMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { docNo: 'TRF-RCV' } })),
}))

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))
vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listTransfersFn: transfersMock,
  listTransferDestinationsFn: destinationsMock,
  listSkuOptionsFn: async () => [
    { skuId: 'sku-1', skuCode: 'SUSU', productName: 'Susu UHT', productType: 'RETAIL' as const, baseUomId: 'u-pcs', baseUomCode: 'pcs' },
  ],
  getTransferFn: async () => null,
  lookupStockBarcodeFn: lookupMock,
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  receiveTransferFn: receiveMock,
  saveTransferDraftFn: saveDraftMock,
  sendTransferFn: sendMock,
}))

function renderTab() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <TransfersTab />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  optionsMock.mockResolvedValue([OUTLET_A])
  destinationsMock.mockResolvedValue([OUTLET_A, OUTLET_B, OUTLET_C])
  saveDraftMock.mockClear()
  sendMock.mockClear()
  sendMock.mockResolvedValue({ ok: true, data: { docNo: 'TRF-NEW' } })
  transfersMock.mockResolvedValue([
    { id: 't1', docNo: 'TRF-1', status: 'SENT', fromOutletId: 'o-a', toOutletId: 'o-b', businessDate: '2026-11-20' },
    { id: 't2', docNo: 'TRF-2', status: 'SENT', fromOutletId: 'o-b', toOutletId: 'o-a', businessDate: '2026-11-20' },
    { id: 't3', docNo: 'TRF-3', status: 'RECEIVED', fromOutletId: 'o-a', toOutletId: 'o-gone', businessDate: '2026-11-20' },
  ])
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('TransfersTab', () => {
  it('offers Receive only on transfers whose destination is one of the actor outlets', async () => {
    renderTab()

    // Names come from the destination list, so a destination outside the actor scope still shows its name.
    expect((await screen.findAllByText('Outlet A → Outlet B')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Outlet B → Outlet A').length).toBeGreaterThan(0)

    // The list is rendered once per layout (table and cards). Only TRF-2 (destination = Outlet A)
    // can be received, so there is exactly one Receive button per rendering of TRF-2; TRF-1 has none.
    const copies = screen.getAllByText('TRF-2').length
    expect(screen.getAllByRole('button', { name: 'Receive' })).toHaveLength(copies)
  })

  it('shows a neutral label instead of the raw id for an unknown outlet', async () => {
    renderTab()

    expect((await screen.findAllByText('Outlet A → Other outlet')).length).toBeGreaterThan(0)
    expect(screen.queryByText(/o-gone/)).toBeNull()
  })

  it('selects the scanned SKU and increments qty on repeated scans', async () => {
    lookupMock.mockResolvedValue({ skuId: 'sku-1', uomId: 'u-pcs', uomCode: 'pcs', isBase: true })
    renderTab()
    await screen.findAllByText('Outlet A → Outlet B')

    const scan = screen.getByLabelText('Scan or type a barcode')
    fireEvent.change(scan, { target: { value: '8991001000001' } })
    fireEvent.keyDown(scan, { key: 'Enter' })

    expect(await screen.findByText('Unit: pcs')).toBeTruthy()
    expect((screen.getByLabelText('Qty') as HTMLInputElement).value).toBe('1')

    fireEvent.change(scan, { target: { value: '8991001000001' } })
    fireEvent.keyDown(scan, { key: 'Enter' })

    await vi.waitFor(() => {
      expect((screen.getByLabelText('Qty') as HTMLInputElement).value).toBe('2')
    })
  })

  it('excludes destination outlets of a different legal entity after selecting the source outlet', async () => {
    const user = userEvent.setup()
    renderTab()
    await screen.findAllByText('Outlet A → Outlet B')

    await user.click(screen.getByRole('combobox', { name: 'From outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))

    await user.click(screen.getByRole('combobox', { name: 'To outlet' }))
    expect(await screen.findByRole('option', { name: 'Outlet B' })).toBeTruthy()
    expect(screen.queryByRole('option', { name: 'Outlet C' })).toBeNull()
  })

  it('reuses the saved draft id when retrying a failed transfer send', async () => {
    const user = userEvent.setup()
    sendMock
      .mockResolvedValueOnce({ ok: false, errorKey: 'admin.stock.err.blockedByStocktake', errorParams: { docNo: 'OPN-1' } })
      .mockResolvedValueOnce({ ok: true, data: { docNo: 'TRF-9' } })
    renderTab()
    await screen.findAllByText('Outlet A → Outlet B')

    await user.click(screen.getByRole('combobox', { name: 'From outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await user.click(screen.getByRole('combobox', { name: 'To outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet B' }))
    await user.click(screen.getByRole('combobox', { name: 'Item' }))
    await user.click(await screen.findByRole('option', { name: /Susu UHT/ }))
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '3' } })

    const sendBtn = screen.getByRole('button', { name: 'Send transfer' })
    await user.click(sendBtn)
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))

    await user.click(sendBtn)
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalledTimes(2))

    expect(saveDraftMock).toHaveBeenNthCalledWith(1, expect.objectContaining({ data: expect.not.objectContaining({ id: 'trf-draft-1' }) }))
    expect(saveDraftMock).toHaveBeenNthCalledWith(2, expect.objectContaining({ data: expect.objectContaining({ id: 'trf-draft-1' }) }))
  })
})
