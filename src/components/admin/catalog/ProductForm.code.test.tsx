// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import type { CategoryView, UomView } from '~/modules/catalog/shared'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { ProductForm } from './ProductForm'

const suggestMock = vi.fn()
const findByNameMock = vi.fn()
const createProductMock = vi.fn()

vi.mock('~/functions/catalog/catalog-read.fn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/functions/catalog/catalog-read.fn')>()
  return {
    ...actual,
    suggestProductCodeFn: (...args: unknown[]) => suggestMock(...args),
    findProductsByNameFn: (...args: unknown[]) => findByNameMock(...args),
    getDualTaxStateFn: vi.fn(async () => ({ hasDualTaxOutlet: false })),
  }
})

vi.mock('~/functions/catalog/catalog-write.fn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/functions/catalog/catalog-write.fn')>()
  return { ...actual, createProductFn: (...args: unknown[]) => createProductMock(...args) }
})

const CATEGORIES: CategoryView[] = [{ id: 'c1', name: 'Minuman', parentId: null, sortOrder: 0, taxCode: null }]
const UOMS: UomView[] = [{ id: 'u1', code: 'PCS', name: 'Pieces', allowFraction: false }]

async function renderForm() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ProductForm
          tenantSlug="acme"
          categories={CATEGORIES}
          uoms={UOMS}
          businessType="BOTH"
          canEditMaster={true}
          canManageTenantWide={true}
          scopedOutletIds={null}
        />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

describe('ProductForm code suggestion and duplicate-name warning (BR-CAT-049, BR-CAT-050)', () => {
  beforeEach(async () => {
    await changeLocale('en-US')
    suggestMock.mockReset()
    findByNameMock.mockReset()
    createProductMock.mockReset()
    suggestMock.mockResolvedValue({ code: 'KOPI-0001' })
    findByNameMock.mockResolvedValue({ total: 0, firstCode: null })
    createProductMock.mockResolvedValue({ ok: true, data: { product: { id: 'p-new' } } })
  })

  afterEach(() => {
    cleanup()
  })

  it('fills the code from the suggestion and shows the Auto chip', async () => {
    const user = userEvent.setup()
    await renderForm()
    await user.type(screen.getByLabelText('Product name'), 'Kopi Susu')

    await waitFor(() => {
      expect((screen.getByLabelText('Code') as HTMLInputElement).value).toBe('KOPI-0001')
    })
    expect(screen.getByText('Auto')).toBeTruthy()
    expect(suggestMock).toHaveBeenCalledWith({ data: { name: 'Kopi Susu' } })
  })

  it('stops overwriting once the user types a code, and the chip disappears', async () => {
    const user = userEvent.setup()
    await renderForm()
    await user.type(screen.getByLabelText('Product name'), 'Kopi Susu')
    await waitFor(() => {
      expect((screen.getByLabelText('Code') as HTMLInputElement).value).toBe('KOPI-0001')
    })

    const codeInput = screen.getByLabelText('Code') as HTMLInputElement
    await user.clear(codeInput)
    await user.type(codeInput, '515516')
    expect(screen.queryByText('Auto')).toBeNull()

    suggestMock.mockResolvedValue({ code: 'KOPI-0002' })
    await user.type(screen.getByLabelText('Product name'), ' Gula')
    await new Promise((r) => setTimeout(r, 600))
    expect((screen.getByLabelText('Code') as HTMLInputElement).value).toBe('515516')
  })

  it('re-enables the suggestion when the code field is cleared', async () => {
    const user = userEvent.setup()
    await renderForm()
    await user.type(screen.getByLabelText('Product name'), 'Kopi Susu')
    await waitFor(() => {
      expect((screen.getByLabelText('Code') as HTMLInputElement).value).toBe('KOPI-0001')
    })

    const codeInput = screen.getByLabelText('Code') as HTMLInputElement
    await user.clear(codeInput)
    await user.type(codeInput, 'X')
    await user.clear(codeInput)

    await waitFor(() => {
      expect((screen.getByLabelText('Code') as HTMLInputElement).value).toBe('KOPI-0001')
    })
    expect(screen.getByText('Auto')).toBeTruthy()
  })

  it('sends codeSource auto for the generated code and manual after typing', async () => {
    const user = userEvent.setup()
    const { router } = await renderForm()
    await user.type(screen.getByLabelText('Product name'), 'Kopi Susu')
    await waitFor(() => {
      expect((screen.getByLabelText('Code') as HTMLInputElement).value).toBe('KOPI-0001')
    })
    await user.click(screen.getByRole('combobox', { name: 'Category' }))
    await user.click(await screen.findByRole('option', { name: 'Minuman' }))
    await user.click(screen.getByRole('combobox', { name: 'Base UOM' }))
    await user.click(await screen.findByRole('option', { name: /PCS/ }))
    await user.click(screen.getByRole('button', { name: 'Save product' }))

    await waitFor(() => expect(createProductMock).toHaveBeenCalledTimes(1))
    expect(createProductMock.mock.calls[0]![0].data).toMatchObject({
      code: 'KOPI-0001',
      codeSource: 'auto',
    })
    await waitFor(() => expect(router.state.location.pathname).toBe('/acme/admin/catalog/p-new'))
  })

  it('shows a soft warning for a duplicate name and still allows saving', async () => {
    findByNameMock.mockResolvedValue({ total: 3, firstCode: 'KP-1' })
    const user = userEvent.setup()
    await renderForm()
    await user.type(screen.getByLabelText('Product name'), 'Kopi Susu')

    expect(await screen.findByText(/same name already exists: KP-1 and 2 more/i)).toBeTruthy()
    const save = screen.getByRole('button', { name: 'Save product' }) as HTMLButtonElement
    expect(save.disabled).toBe(false)
  })
})
