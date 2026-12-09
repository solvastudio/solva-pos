// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { TransferDetailView } from './TransferDetailView'

const OUTLET_A = { id: 'o-a', code: 'OUT01', name: 'Outlet A', legalEntityId: 'le-1' }
const OUTLET_B = { id: 'o-b', code: 'OUT02', name: 'Outlet B', legalEntityId: 'le-1' }

const { optionsMock, destinationsMock, getTransferMock, sendMock, cancelDocMock } = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  destinationsMock: vi.fn(async () => [] as unknown[]),
  getTransferMock: vi.fn(async (_arg?: unknown) => null as unknown),
  sendMock: vi.fn(async (_arg?: unknown): Promise<unknown> => ({ ok: true as const, data: { docNo: 'TRF-NEW' } })),
  cancelDocMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { docNo: 'DRAFT-TRF' } })),
}))

vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  getTransferFn: getTransferMock,
  listTransferDestinationsFn: destinationsMock,
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  cancelStockDocDraftFn: cancelDocMock,
  receiveTransferFn: vi.fn(async () => ({ ok: true as const, data: { docNo: 'TRF-RCV' } })),
  sendTransferFn: sendMock,
}))

async function renderDetail(id: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <TransferDetailView id={id} back={undefined} />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  optionsMock.mockResolvedValue([OUTLET_A])
  destinationsMock.mockResolvedValue([OUTLET_A, OUTLET_B])
  getTransferMock.mockReset()
  sendMock.mockClear()
  cancelDocMock.mockClear()
  sendMock.mockResolvedValue({ ok: true, data: { docNo: 'TRF-NEW' } })
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('TransferDetailView', () => {
  it('offers Receive only on transfers whose destination is one of the actor outlets', async () => {
    getTransferMock.mockResolvedValue({
      id: 't2',
      docNo: 'TRF-2',
      status: 'SENT',
      fromOutletId: 'o-b',
      toOutletId: 'o-a',
      businessDate: '2026-11-20',
      note: null,
      cancelReason: null,
      lines: [{ lineId: 'l1', skuId: 'sku-1', skuCode: 'SUSU', productName: 'Susu UHT', uomId: 'u-pcs', uomCode: 'pcs', qtyInput: '2', qtySentBase: '2', valueSent: null, qtyReceivedBase: null }],
    })
    await renderDetail('t2')
    expect(await screen.findByRole('button', { name: 'Receive' })).toBeTruthy()

    cleanup()
    getTransferMock.mockResolvedValue({
      id: 't1',
      docNo: 'TRF-1',
      status: 'SENT',
      fromOutletId: 'o-a',
      toOutletId: 'o-b',
      businessDate: '2026-11-20',
      note: null,
      cancelReason: null,
      lines: [{ lineId: 'l1', skuId: 'sku-1', skuCode: 'SUSU', productName: 'Susu UHT', uomId: 'u-pcs', uomCode: 'pcs', qtyInput: '2', qtySentBase: '2', valueSent: null, qtyReceivedBase: null }],
    })
    await renderDetail('t1')
    expect(await screen.findByText('Transfer TRF-1')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Receive' })).toBeNull()
  })

  it('offers Send transfer and Cancel draft for a DRAFT transfer from an actor outlet', async () => {
    const user = userEvent.setup()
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

    await renderDetail('t-draft')
    expect(await screen.findByText('2 pcs')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Send transfer' })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Cancel draft' }))
    await user.type(await screen.findByLabelText('Reason for canceling'), 'no stock')
    await user.click(screen.getAllByRole('button', { name: 'Cancel draft' }).at(-1)!)

    await waitFor(() =>
      expect(cancelDocMock).toHaveBeenCalledWith({
        data: { kind: 'TRANSFER', id: 't-draft', reason: 'no stock' },
      }),
    )
  })

  it('sends the draft; a failed send can be retried', async () => {
    const user = userEvent.setup()
    sendMock
      .mockResolvedValueOnce({ ok: false, errorKey: 'admin.stock.err.blockedByStocktake', errorParams: { docNo: 'OPN-1' } })
      .mockResolvedValueOnce({ ok: true, data: { docNo: 'TRF-9' } })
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

    await renderDetail('trf-draft-1')
    const sendBtn = await screen.findByRole('button', { name: 'Send transfer' })

    await user.click(sendBtn)
    await waitFor(() => expect(sendMock).toHaveBeenNthCalledWith(1, { data: { id: 'trf-draft-1' } }))

    await user.click(sendBtn)
    await waitFor(() => expect(sendMock).toHaveBeenNthCalledWith(2, { data: { id: 'trf-draft-1' } }))
  })

  it('links 1-line transfer to Copy and shows toast for multi-line transfer', async () => {
    const user = userEvent.setup()
    getTransferMock.mockResolvedValue({
      id: 'trf-1',
      docNo: 'TRF-10',
      status: 'RECEIVED',
      fromOutletId: 'o-a',
      toOutletId: 'o-b',
      businessDate: '2026-11-20',
      note: null,
      cancelReason: null,
      lines: [{ lineId: 'l1', skuId: 'sku-1', skuCode: 'SUSU', productName: 'Susu UHT', uomId: 'u-pcs', uomCode: 'pcs', qtyInput: '4', qtySentBase: '4', valueSent: null, qtyReceivedBase: '4' }],
    })
    await renderDetail('trf-1')
    const copyLink = await screen.findByRole('link', { name: 'Copy to new draft' })
    expect(copyLink.getAttribute('href')).toContain('/transfers/new?copyFrom=trf-1')

    cleanup()
    getTransferMock.mockResolvedValue({
      id: 'trf-2',
      docNo: 'TRF-11',
      status: 'RECEIVED',
      fromOutletId: 'o-a',
      toOutletId: 'o-b',
      businessDate: '2026-11-20',
      note: null,
      cancelReason: null,
      lines: [
        { lineId: 'l1', skuId: 'sku-1', skuCode: 'SUSU', productName: 'Susu UHT', uomId: 'u-pcs', uomCode: 'pcs', qtyInput: '1', qtySentBase: '1', valueSent: null, qtyReceivedBase: '1' },
        { lineId: 'l2', skuId: 'sku-1', skuCode: 'SUSU', productName: 'Susu UHT', uomId: 'u-pcs', uomCode: 'pcs', qtyInput: '2', qtySentBase: '2', valueSent: null, qtyReceivedBase: '2' },
      ],
    })
    const { router } = await renderDetail('trf-2')
    const multiCopyBtn = await screen.findByRole('button', { name: 'Copy to new draft' })
    await user.click(multiCopyBtn)
    expect(
      await screen.findByText("This transfer has more than one line and can't be copied into the single-line form."),
    ).toBeTruthy()
    expect(router.state.location.pathname).toBe('/acme/admin')
  })
})
