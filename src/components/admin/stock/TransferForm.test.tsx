// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { pickSkuSingle } from '../../../../tests/helpers/pick-sku'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { TransferForm } from './TransferForm'

const OUTLET_A = { id: 'o-a', code: 'OUT01', name: 'Outlet A', legalEntityId: 'le-1' }
const OUTLET_B = { id: 'o-b', code: 'OUT02', name: 'Outlet B', legalEntityId: 'le-1' }
const OUTLET_C = { id: 'o-c', code: 'OUT03', name: 'Outlet C', legalEntityId: 'le-2' }

const { optionsMock, destinationsMock, lookupMock, saveDraftMock } = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  destinationsMock: vi.fn(async () => [] as unknown[]),
  lookupMock: vi.fn(async (_arg?: unknown) => null as unknown),
  saveDraftMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'trf-draft-1', docNo: 'DRAFT' } })),
}))

vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', async () => {
  const { makeStockSkuFns } = await import('../../../../tests/helpers/sku-picker-mocks')
  return {
    listTransferDestinationsFn: destinationsMock,
    lookupStockBarcodeFn: lookupMock,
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
      {
        skuId: 'sku-menu',
        skuCode: 'NASI',
        productName: 'Nasi Goreng',
        productType: 'MENU_FNB',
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

async function renderForm(props: Partial<React.ComponentProps<typeof TransferForm>> = {}) {
  const callbacks = { onSaved: vi.fn(), onClose: vi.fn() }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const view = await renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <TransferForm initial={null} {...callbacks} {...props} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { ...view, ...callbacks }
}

beforeEach(async () => {
  optionsMock.mockResolvedValue([OUTLET_A])
  destinationsMock.mockResolvedValue([OUTLET_A, OUTLET_B, OUTLET_C])
  saveDraftMock.mockClear()
  lookupMock.mockReset()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('TransferForm', () => {
  it('selects the scanned SKU and increments qty on repeated scans', async () => {
    lookupMock.mockResolvedValue({ skuId: 'sku-1', uomId: 'u-pcs', uomCode: 'pcs', isBase: true })
    await renderForm()

    const scan = screen.getByLabelText('Scan or type a barcode')
    fireEvent.change(scan, { target: { value: '8991001000001' } })
    fireEvent.keyDown(scan, { key: 'Enter' })

    expect(await screen.findByText('Unit: pcs')).toBeTruthy()
    expect((screen.getByLabelText('Qty') as HTMLInputElement).value).toBe('1')

    fireEvent.change(scan, { target: { value: '8991001000001' } })
    fireEvent.keyDown(scan, { key: 'Enter' })

    await waitFor(() => {
      expect((screen.getByLabelText('Qty') as HTMLInputElement).value).toBe('2')
    })
  })

  it('excludes destination outlets of a different legal entity after selecting the source outlet', async () => {
    const user = userEvent.setup()
    await renderForm()

    await user.click(await screen.findByRole('combobox', { name: 'From outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))

    await user.click(screen.getByRole('combobox', { name: 'To outlet' }))
    expect(await screen.findByRole('option', { name: 'Outlet B' })).toBeTruthy()
    expect(screen.queryByRole('option', { name: 'Outlet C' })).toBeNull()
  })

  it('sends stock out of an inactive outlet but never into one (BR-TNT-006)', async () => {
    const closed = { ...OUTLET_A, isActive: false }
    optionsMock.mockResolvedValue([closed])
    destinationsMock.mockResolvedValue([closed, OUTLET_B, { ...OUTLET_C, legalEntityId: 'le-1', isActive: false }])
    const user = userEvent.setup()
    await renderForm()

    await user.click(await screen.findByRole('combobox', { name: 'From outlet' }))
    await user.click(await screen.findByRole('option', { name: /Outlet A/ }))
    await user.click(screen.getByRole('combobox', { name: 'To outlet' }))

    expect(await screen.findByRole('option', { name: 'Outlet B' })).toBeTruthy()
    expect(screen.queryByRole('option', { name: /Outlet C/ })).toBeNull()
  })

  it('accepts comma-decimal qty in id-ID and submits canonical dot-decimal value', async () => {
    const user = userEvent.setup()
    await renderForm()

    await user.click(await screen.findByRole('combobox', { name: 'From outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await user.click(screen.getByRole('combobox', { name: 'To outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet B' }))
    await pickSkuSingle(user, screen.getByRole('button', { name: 'Item' }), 'Susu UHT', 'Choose item')

    await changeLocale('id-ID')
    fireEvent.change(await screen.findByLabelText('Qty'), { target: { value: '2,5' } })
    await user.click(screen.getByRole('button', { name: 'Simpan draft' }))

    await waitFor(() =>
      expect(saveDraftMock).toHaveBeenCalledWith({
        data: expect.objectContaining({
          lines: [expect.objectContaining({ qtyInput: '2.5' })],
        }),
      }),
    )
  })

  it('saves a draft and reports it without offering a Send transfer button', async () => {
    const user = userEvent.setup()
    const { onSaved } = await renderForm()
    expect(screen.queryByRole('button', { name: 'Send transfer' })).toBeNull()

    await user.click(await screen.findByRole('combobox', { name: 'From outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet A' }))
    await user.click(screen.getByRole('combobox', { name: 'To outlet' }))
    await user.click(await screen.findByRole('option', { name: 'Outlet B' }))
    await pickSkuSingle(user, screen.getByRole('button', { name: 'Item' }), 'Susu UHT', 'Choose item')
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '3' } })

    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ id: 'trf-draft-1', docNo: 'DRAFT' }))
    expect(screen.queryByRole('button', { name: 'Send transfer' })).toBeNull()
  })

  it('rejects a scanned menu SKU', async () => {
    lookupMock.mockResolvedValue({ skuId: 'sku-menu', uomId: 'u-pcs', uomCode: 'pcs', isBase: true })
    await renderForm()

    const scan = screen.getByLabelText('Scan or type a barcode')
    fireEvent.change(scan, { target: { value: '8991001000002' } })
    fireEvent.keyDown(scan, { key: 'Enter' })

    expect(await screen.findByText(/cannot be picked in this document/)).toBeTruthy()
    expect(screen.queryByText('Unit: pcs')).toBeNull()
  })

  it('replaces the item with the picker and offers only stock SKUs', async () => {
    const user = userEvent.setup()
    await renderForm()

    await user.click(screen.getByRole('button', { name: 'Item' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose item' })
    expect(await within(dialog).findByText('Susu UHT')).toBeTruthy()
    expect(within(dialog).queryByText('Nasi Goreng')).toBeNull()
  })
})
