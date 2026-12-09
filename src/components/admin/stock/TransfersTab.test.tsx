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

const { optionsMock, destinationsMock, transfersMock, getTransferMock, lookupMock, saveDraftMock, sendMock, receiveMock, cancelDocMock } =
  vi.hoisted(() => ({
    optionsMock: vi.fn(async () => [] as unknown[]),
    destinationsMock: vi.fn(async () => [] as unknown[]),
    transfersMock: vi.fn(async (_arg?: unknown) => ({ rows: [] as unknown[], total: 0 })),
    getTransferMock: vi.fn(async (_arg?: unknown) => null as unknown),
    lookupMock: vi.fn(async (_arg?: unknown) => null as unknown),
    saveDraftMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'trf-draft-1', docNo: 'DRAFT' } })),
    sendMock: vi.fn(async (_arg?: unknown): Promise<unknown> => ({ ok: true as const, data: { docNo: 'TRF-NEW' } })),
    receiveMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { docNo: 'TRF-RCV' } })),
    cancelDocMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { docNo: 'DRAFT-TRF' } })),
  }))

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))
vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  listTransfersPageFn: transfersMock,
  listTransferDestinationsFn: destinationsMock,
  listSkuOptionsFn: async () => [
    {
      skuId: 'sku-1',
      skuCode: 'SUSU',
      productName: 'Susu UHT',
      productType: 'RETAIL' as const,
      baseUomId: 'u-pcs',
      baseUomCode: 'pcs',
      uoms: [{ uomId: 'u-pcs', uomCode: 'pcs', factor: '1', isBase: true }],
    },
  ],
  getTransferFn: getTransferMock,
  lookupStockBarcodeFn: lookupMock,
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: cancelDocMock,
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
  cancelDocMock.mockClear()
  transfersMock.mockClear()
  getTransferMock.mockResolvedValue(null)
  sendMock.mockResolvedValue({ ok: true, data: { docNo: 'TRF-NEW' } })
  const defaultRows = [
    { id: 't1', docNo: 'TRF-1', status: 'SENT', fromOutletId: 'o-a', toOutletId: 'o-b', businessDate: '2026-11-20' },
    { id: 't2', docNo: 'TRF-2', status: 'SENT', fromOutletId: 'o-b', toOutletId: 'o-a', businessDate: '2026-11-20' },
    { id: 't3', docNo: 'TRF-3', status: 'RECEIVED', fromOutletId: 'o-a', toOutletId: 'o-gone', businessDate: '2026-11-20' },
  ]
  transfersMock.mockResolvedValue({ rows: defaultRows, total: defaultRows.length })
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

  it('sends only after the first draft save and reuses the draft id when retrying a failed send', async () => {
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

    expect(screen.queryByRole('button', { name: 'Send transfer' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    const sendBtn = await screen.findByRole('button', { name: 'Send transfer' })
    expect(sendMock).not.toHaveBeenCalled()

    await user.click(sendBtn)
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))

    await user.click(sendBtn)
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalledTimes(2))

    expect(saveDraftMock).toHaveBeenNthCalledWith(1, expect.objectContaining({ data: expect.not.objectContaining({ id: 'trf-draft-1' }) }))
    expect(saveDraftMock).toHaveBeenNthCalledWith(2, expect.objectContaining({ data: expect.objectContaining({ id: 'trf-draft-1' }) }))
    expect(saveDraftMock).toHaveBeenNthCalledWith(3, expect.objectContaining({ data: expect.objectContaining({ id: 'trf-draft-1' }) }))
  })

  it('drops the form draft once that same draft is sent from the list dialog', async () => {
    const user = userEvent.setup()
    transfersMock.mockResolvedValue({
      rows: [{ id: 'trf-draft-1', docNo: 'DRAFT-TRF', status: 'DRAFT', fromOutletId: 'o-a', toOutletId: 'o-b', businessDate: '2026-11-20', cancelReason: null }],
      total: 1,
    })
    getTransferMock.mockResolvedValue({
      id: 'trf-draft-1',
      docNo: 'DRAFT-TRF',
      status: 'DRAFT',
      fromOutletId: 'o-a',
      toOutletId: 'o-b',
      businessDate: '2026-11-20',
      note: null,
      cancelReason: null,
      lines: [{ lineId: 'l1', skuId: 'sku-1', skuCode: 'SUSU', productName: 'Susu UHT', uomId: 'u-pcs', uomCode: 'pcs', qtyInput: '3', qtySentBase: '3', valueSent: null, qtyReceivedBase: null }],
    })
    renderTab()
    await screen.findAllByText('DRAFT-TRF')

    await user.click(screen.getByRole('combobox', { name: 'From outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await user.click(screen.getByRole('combobox', { name: 'To outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet B' }))
    await user.click(screen.getByRole('combobox', { name: 'Item' }))
    await user.click(await screen.findByRole('option', { name: /Susu UHT/ }))
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '3' } })
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await screen.findByRole('button', { name: 'Send transfer' })

    await user.click(screen.getAllByRole('button', { name: 'Open draft' })[0]!)
    await screen.findByText('3 pcs')
    await user.click(screen.getAllByRole('button', { name: 'Send transfer' }).at(-1)!)
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalledWith({ data: { id: 'trf-draft-1' } }))
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Send transfer' })).toBeNull())
  })

  it('opens a DRAFT transfer dialog with Send and Cancel draft buttons, and displays canceled reason on rows', async () => {
    const user = userEvent.setup()
    const trfRows = [
      { id: 't-draft', docNo: 'DRAFT-TRF', status: 'DRAFT', fromOutletId: 'o-a', toOutletId: 'o-b', businessDate: '2026-11-20', cancelReason: null },
      { id: 't-canc', docNo: 'DRAFT-TRF-C', status: 'CANCELED', fromOutletId: 'o-a', toOutletId: 'o-b', businessDate: '2026-11-20', cancelReason: 'wrong dest' },
    ]
    transfersMock.mockResolvedValue({ rows: trfRows, total: trfRows.length })
    getTransferMock.mockResolvedValue({
      id: 't-draft',
      docNo: 'DRAFT-TRF',
      status: 'DRAFT',
      fromOutletId: 'o-a',
      toOutletId: 'o-b',
      businessDate: '2026-11-20',
      note: null,
      cancelReason: null,
      lines: [{ lineId: 'l1', skuId: 'sku-1', skuCode: 'SUSU', productName: 'Susu UHT', uomId: 'u-pcs', uomCode: 'pcs', qtyInput: '2', qtySentBase: '2', valueSent: null, qtyReceivedBase: null }],
    })

    renderTab()
    expect((await screen.findAllByText('Canceled: wrong dest')).length).toBeGreaterThan(0)

    await user.click(screen.getAllByRole('button', { name: 'Open draft' })[0]!)
    expect(await screen.findByText('2 pcs')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Send transfer' })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Cancel draft' }))
    await user.type(await screen.findByLabelText('Reason for canceling'), 'no stock')
    await user.click(screen.getAllByRole('button', { name: 'Cancel draft' }).at(-1)!)

    await vi.waitFor(() =>
      expect(cancelDocMock).toHaveBeenCalledWith({
        data: { kind: 'TRANSFER', id: 't-draft', reason: 'no stock' },
      }),
    )
  })

  it('filters and paginates Transfer list', async () => {
    const user = userEvent.setup()
    const fifty = Array.from({ length: 50 }, (_, i) => ({
      id: `t-${i}`,
      docNo: `TRF-${i + 1}`,
      status: 'SENT',
      fromOutletId: 'o-a',
      toOutletId: 'o-b',
      businessDate: '2026-11-20',
    }))
    transfersMock.mockResolvedValue({ rows: fifty, total: 120 })
    renderTab()

    await screen.findByText('Showing 1–50 of 120')
    expect(transfersMock).toHaveBeenCalledWith({
      data: expect.objectContaining({ dateFrom: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), dateTo: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), page: 1 }),
    })

    await user.click(screen.getByRole('button', { name: 'Next' }))
    await vi.waitFor(() => expect(transfersMock).toHaveBeenLastCalledWith({ data: expect.objectContaining({ page: 2 }) }))

    await user.type(screen.getByLabelText('Search document no., invoice, or product'), 'susu')
    await vi.waitFor(
      () => expect(transfersMock).toHaveBeenLastCalledWith({ data: expect.objectContaining({ q: 'susu', page: 1 }) }),
      // Debounce plus list re-render can pass the 1 s default when the whole suite runs in parallel.
      { timeout: 3000 },
    )

    await user.click(screen.getByRole('combobox', { name: 'Status' }))
    await user.click(await screen.findByRole('option', { name: 'Sent' }))
    await vi.waitFor(() =>
      expect(transfersMock).toHaveBeenLastCalledWith({ data: expect.objectContaining({ status: 'SENT', page: 1 }) }),
    )
  })

  it('copies a 1-line RECEIVED transfer into the form and shows notice for multi-line transfers', async () => {
    const user = userEvent.setup()
    transfersMock.mockResolvedValue({
      rows: [
        { id: 'trf-1', docNo: 'TRF-10', status: 'RECEIVED', fromOutletId: 'o-a', toOutletId: 'o-b', businessDate: '2026-11-20' },
        { id: 'trf-2', docNo: 'TRF-11', status: 'RECEIVED', fromOutletId: 'o-a', toOutletId: 'o-b', businessDate: '2026-11-20' },
      ],
      total: 2,
    })
    getTransferMock.mockImplementation(async (arg?: unknown) => {
      const id = (arg as { data?: { id?: string } } | undefined)?.data?.id
      return {
        id: id ?? 'trf-1',
        docNo: id === 'trf-2' ? 'TRF-11' : 'TRF-10',
        status: 'RECEIVED',
        fromOutletId: 'o-a',
        toOutletId: 'o-b',
        businessDate: '2026-11-20',
        note: null,
        cancelReason: null,
        lines:
          id === 'trf-2'
            ? [
                { lineId: 'l1', skuId: 'sku-1', skuCode: 'SUSU', productName: 'Susu UHT', uomId: 'u-pcs', uomCode: 'pcs', qtyInput: '1', qtySentBase: '1', valueSent: null, qtyReceivedBase: '1' },
                { lineId: 'l2', skuId: 'sku-1', skuCode: 'SUSU', productName: 'Susu UHT', uomId: 'u-pcs', uomCode: 'pcs', qtyInput: '2', qtySentBase: '2', valueSent: null, qtyReceivedBase: '2' },
              ]
            : [{ lineId: 'l1', skuId: 'sku-1', skuCode: 'SUSU', productName: 'Susu UHT', uomId: 'u-pcs', uomCode: 'pcs', qtyInput: '4', qtySentBase: '4', valueSent: null, qtyReceivedBase: '4' }],
      }
    })

    renderTab()
    await screen.findAllByText('TRF-10')

    const copyButtons = screen.getAllByRole('button', { name: 'Copy to new draft' })
    await user.click(copyButtons[0]!)
    await vi.waitFor(() => expect((screen.getByLabelText('Qty') as HTMLInputElement).value).toBe('4'))

    await user.click(copyButtons[1]!)
    expect(
      await screen.findByText("This transfer has more than one line and can't be copied into the single-line form."),
    ).toBeTruthy()
  })

  it('accepts comma-decimal qty in id-ID and submits canonical dot-decimal value', async () => {
    const user = userEvent.setup()
    renderTab()
    await screen.findAllByText('Outlet A → Outlet B')

    await user.click(screen.getByRole('combobox', { name: 'From outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await user.click(screen.getByRole('combobox', { name: 'To outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet B' }))
    await user.click(screen.getByRole('combobox', { name: 'Item' }))
    await user.click(await screen.findByRole('option', { name: /Susu UHT/ }))

    await changeLocale('id-ID')
    fireEvent.change(await screen.findByLabelText('Qty'), { target: { value: '2,5' } })
    await user.click(screen.getByRole('button', { name: 'Simpan draft' }))

    await vi.waitFor(() =>
      expect(saveDraftMock).toHaveBeenCalledWith({
        data: expect.objectContaining({
          lines: [expect.objectContaining({ qtyInput: '2.5' })],
        }),
      }),
    )
  })
})
