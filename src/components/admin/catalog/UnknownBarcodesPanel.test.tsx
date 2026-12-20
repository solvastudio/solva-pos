// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { UnknownBarcodesPanel } from './UnknownBarcodesPanel'

const { listUnknownMock, listOutletsMock, searchMock, actionMock } = vi.hoisted(() => ({
  listUnknownMock: vi.fn(async (_input?: unknown) => [] as unknown[]),
  listOutletsMock: vi.fn(async () => [] as unknown[]),
  searchMock: vi.fn(async (_arg?: unknown) => ({ items: [] as unknown[], hasMore: false, exactSkuId: null })),
  actionMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: {} })),
}))

vi.mock('~/functions/catalog/catalog-read.fn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/functions/catalog/catalog-read.fn')>()
  return {
    ...actual,
    listUnknownBarcodesFn: (...args: Parameters<typeof actual.listUnknownBarcodesFn>) =>
      listUnknownMock(...args),
  }
})
vi.mock('~/functions/catalog/catalog-write.fn', () => ({ unknownBarcodeActionFn: actionMock }))
vi.mock('~/functions/catalog/recipe.fn', () => ({ searchIngredientOptionsFn: searchMock }))
vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: listOutletsMock,
}))

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <UnknownBarcodesPanel tenantSlug="acme" />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

describe('UnknownBarcodesPanel', () => {
  beforeEach(async () => {
    listOutletsMock.mockResolvedValue([{ id: 'o1', code: 'OUTA', name: 'Outlet A' }])
    listUnknownMock.mockResolvedValue([
      {
        id: 'u1',
        outletId: 'o1',
        barcode: '8991001000002',
        scanCount: 4,
        firstSeenAt: '2026-12-03T08:00:00.000Z',
        lastSeenAt: '2026-12-03T09:00:00.000Z',
        status: 'OPEN',
      },
    ])
    await changeLocale('en-US')
  })

  afterEach(() => {
    cleanup()
  })

  it('renders unknown barcode rows with Register and Ignore actions and zero axe violations', async () => {
    const { container } = renderPanel()

    expect((await screen.findAllByText('8991001000002')).length).toBeGreaterThanOrEqual(1)
    expect((await screen.findAllByRole('button', { name: 'Register' })).length).toBeGreaterThanOrEqual(1)
    expect((await screen.findAllByRole('button', { name: 'Ignore' })).length).toBeGreaterThanOrEqual(1)

    const axeRes = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(axeRes.violations).toEqual([])
  })

  it('keeps the rows on screen, with actions off, while another status loads', async () => {
    const user = userEvent.setup()
    renderPanel()
    await screen.findAllByText('8991001000002')
    listUnknownMock.mockImplementation(() => new Promise<unknown[]>(() => {}))

    await user.click(screen.getByRole('combobox', { name: 'Status' }))
    await user.click(await screen.findByRole('option', { name: 'Ignored' }))

    expect(screen.queryAllByText('8991001000002').length).toBeGreaterThanOrEqual(1)
  })

  it('registers the barcode to the SKU picked in the picker dialog', async () => {
    searchMock.mockResolvedValue({
      items: [
        {
          skuId: '00000000-0000-4000-8000-000000000001',
          skuCode: 'SABUN',
          variantLabel: null,
          productId: 'p-1',
          productName: 'Sabun',
          productType: 'RETAIL',
          trackStock: true,
          taxable: true,
          baseUomId: 'u-pcs',
          baseUomCode: 'pcs',
          uoms: [{ uomId: 'u-pcs', uomCode: 'pcs', factor: '1', isBase: true }],
          hasDormantRecipe: false,
        },
      ],
      hasMore: false,
      exactSkuId: null,
    })
    const user = userEvent.setup()
    renderPanel()

    await user.click((await screen.findAllByRole('button', { name: 'Register' }))[0]!)
    const register = await screen.findByRole('dialog', { name: 'Register 8991001000002' })
    expect((within(register).getByRole('button', { name: 'Register barcode' }) as HTMLButtonElement).disabled).toBe(true)

    await user.click(within(register).getByRole('button', { name: 'Target item' }))
    const picker = await screen.findByRole('dialog', { name: 'Choose item' })
    await user.click(await within(picker).findByText('Sabun'))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Choose item' })).toBeNull())

    await user.click(within(register).getByRole('button', { name: 'Register barcode' }))
    await waitFor(() =>
      expect(actionMock).toHaveBeenCalledWith({
        data: { action: 'register', id: 'u1', skuId: '00000000-0000-4000-8000-000000000001' },
      }),
    )
  })
})
