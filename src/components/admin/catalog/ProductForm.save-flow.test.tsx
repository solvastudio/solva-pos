// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import type { AdminProductDetail } from '~/modules/catalog/shared'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { ProductForm } from './ProductForm'

const updateProductMock = vi.fn()
const createProductMock = vi.fn()
const previewMock = vi.fn()

vi.mock('~/functions/catalog/catalog-write.fn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/functions/catalog/catalog-write.fn')>()
  return {
    ...actual,
    updateProductFn: (...args: unknown[]) => updateProductMock(...args),
    createProductFn: (...args: unknown[]) => createProductMock(...args),
  }
})

vi.mock('~/functions/catalog/catalog-read.fn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/functions/catalog/catalog-read.fn')>()
  return {
    ...actual,
    findProductsByNameFn: async () => ({ total: 0, firstCode: null }),
    suggestProductCodeFn: async () => ({ code: 'KAOS-0001' }),
    previewProductCodeChangeFn: (...args: unknown[]) => previewMock(...args),
    getDualTaxStateFn: vi.fn(async () => ({ hasDualTaxOutlet: false })),
  }
})

const DETAIL: AdminProductDetail = {
  product: {
    id: 'p1',
    categoryId: 'c1',
    code: 'KAOS',
    name: 'Kaos Polos',
    productType: 'RETAIL',
    hasVariants: true,
    baseUomId: 'u1',
    trackStock: true,
    taxable: true,
    taxCode: null,
    isActive: true,
    isOpenPrice: false,
    isSellable: true,
    sortOrder: 0,
  },
  attributes: [],
  skus: [],
  skuAttributeLinks: [],
  skuUoms: [],
  barcodes: [],
  prices: [],
  availability: [],
  outlets: [],
  recipeItemCount: 0,
  modifierGroupLinkCount: 0,
}

async function renderForm(detail: AdminProductDetail | null = DETAIL) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  await renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ProductForm
          tenantSlug="acme"
          detail={detail}
          categories={[{ id: 'c1', name: 'Pakaian', parentId: null, sortOrder: 0, taxCode: null }]}
          uoms={[{ id: 'u1', code: 'PCS', name: 'Pieces', allowFraction: false }]}
          canEditMaster={true}
          canManageTenantWide={true}
          scopedOutletIds={null}
        />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

/** New product with every required field filled and the variant switch on. */
async function startVariantProduct() {
  const user = userEvent.setup()
  await renderForm(null)
  await user.type(screen.getByLabelText('Product name'), 'Kaos')
  await user.type(screen.getByLabelText('Code'), 'KAOS')
  await user.click(screen.getByRole('combobox', { name: 'Category' }))
  await user.click(await screen.findByRole('option', { name: 'Pakaian' }))
  await user.click(screen.getByRole('combobox', { name: 'Base UOM' }))
  await user.click(await screen.findByRole('option', { name: /PCS/ }))
  await user.click(screen.getByRole('switch', { name: 'Product has variants' }))
  return user
}

const attrName = (row: number) => screen.getAllByLabelText('Attribute name')[row]!
const attrValues = (row: number) => screen.getAllByLabelText('Values (comma separated)')[row]!
const isRed = (input: HTMLElement) => input.getAttribute('aria-invalid') === 'true'
const INCOMPLETE = 'Enter the attribute name and at least one value.'

describe('ProductForm save confirmations', () => {
  beforeEach(async () => {
    await changeLocale('en-US')
    updateProductMock.mockReset()
    updateProductMock.mockResolvedValue({ ok: true, data: {} })
    createProductMock.mockReset()
    previewMock.mockReset()
    previewMock.mockResolvedValue({
      plan: { rename: [{ skuId: 's1', from: 'KAOS-S', to: 'BAJU-S' }], skipped: [] },
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('asks before saving a deactivation', async () => {
    const user = userEvent.setup()
    await renderForm()

    await user.click(screen.getByRole('switch', { name: 'Active product' }))
    await user.click(screen.getByRole('button', { name: 'Save product' }))

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(updateProductMock).not.toHaveBeenCalled()

    const confirm = screen.getAllByRole('button', { name: 'Deactivate product' }).at(-1)!
    await user.click(confirm)

    expect(updateProductMock).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ isActive: false }) }),
    )
  })

  it('asks what to do with SKU codes when the code of a variant product changes', async () => {
    const user = userEvent.setup()
    await renderForm()

    const code = screen.getByLabelText('Code')
    await user.clear(code)
    await user.type(code, 'BAJU')
    await user.click(screen.getByRole('button', { name: 'Save product' }))

    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(updateProductMock).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Parent code only' }))

    expect(updateProductMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ code: 'BAJU', renameSkuPrefix: false }),
      }),
    )
  })

  it('focuses the first empty field and drops its error as soon as it is filled', async () => {
    const user = userEvent.setup()
    await renderForm()

    const name = screen.getByLabelText('Product name')
    await user.clear(name)
    await user.clear(screen.getByLabelText('Code'))
    await user.click(screen.getByRole('button', { name: 'Save product' }))

    expect(document.activeElement).toBe(name)
    expect(name.getAttribute('aria-invalid')).toBe('true')
    await user.type(name, 'Kaos')
    expect(name.getAttribute('aria-invalid')).toBeNull()
    expect(updateProductMock).not.toHaveBeenCalled()
  })

  it('keeps Save enabled for an invalid variant draft and points at the values', async () => {
    const user = await startVariantProduct()
    await user.type(screen.getByLabelText('Attribute name'), 'Size')
    const values = screen.getByLabelText('Values (comma separated)')
    const tooMany = Array.from({ length: 101 }, (_, i) => `v${i}`).join(',')
    fireEvent.change(values, { target: { value: tooMany } })

    const save = screen.getByRole('button', { name: 'Save product' }) as HTMLButtonElement
    expect(save.disabled).toBe(false)
    await user.click(save)

    expect(document.activeElement).toBe(values)
    expect(values.getAttribute('aria-invalid')).toBe('true')
    expect(createProductMock).not.toHaveBeenCalled()
  })

  it('explains an invalid variant draft in the selected language', async () => {
    const user = userEvent.setup()
    await renderForm(null)

    await user.click(screen.getByRole('switch', { name: 'Product has variants' }))
    await user.type(screen.getByLabelText('Attribute name'), 'Size')
    await user.type(screen.getByLabelText('Values (comma separated)'), 'S, M, S')
    expect(screen.getByRole('alert').textContent).toBe('The value "S" is listed more than once.')

    await act(() => changeLocale('id-ID'))
    expect(screen.getByRole('alert').textContent).toBe('Nilai "S" ditulis lebih dari sekali.')
  })

  it('asks for an attribute when variants are on but nothing is filled, only after Save', async () => {
    const user = await startVariantProduct()
    expect(screen.queryByText(INCOMPLETE)).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Save product' }))

    expect(screen.getByRole('alert').textContent).toBe(INCOMPLETE)
    expect(document.activeElement).toBe(attrName(0))
    expect(isRed(attrName(0))).toBe(true)
    expect(createProductMock).not.toHaveBeenCalled()
  })

  it('does not drop a half-filled attribute: it points at the empty part', async () => {
    createProductMock.mockResolvedValue({ ok: false, errorKey: 'x' })
    const user = await startVariantProduct()
    await user.type(attrName(0), 'Size')
    await user.type(attrValues(0), 'S, M')
    await user.click(screen.getByRole('button', { name: 'Add attribute' }))
    await user.type(attrName(1), 'Color')

    await user.click(screen.getByRole('button', { name: 'Save product' }))

    expect(createProductMock).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(attrValues(1))
    expect([isRed(attrValues(0)), isRed(attrValues(1)), isRed(attrName(1))]).toEqual([false, true, false])

    await user.type(attrValues(1), 'Red')
    expect(screen.queryByText(INCOMPLETE)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Save product' }))
    expect(createProductMock.mock.calls[0]![0].data.attributes).toEqual([
      { name: 'Size', values: ['S', 'M'] },
      { name: 'Color', values: ['Red'] },
    ])
  })

  it('marks the second name when an attribute name is used twice', async () => {
    const user = await startVariantProduct()
    await user.type(attrName(0), 'Size')
    await user.type(attrValues(0), 'S')
    await user.click(screen.getByRole('button', { name: 'Add attribute' }))
    await user.type(attrName(1), 'size')
    await user.type(attrValues(1), 'M')

    await user.click(screen.getByRole('button', { name: 'Save product' }))

    expect(document.activeElement).toBe(attrName(1))
    expect([isRed(attrName(0)), isRed(attrName(1))]).toEqual([false, true])
    expect([isRed(attrValues(0)), isRed(attrValues(1))]).toEqual([false, false])
    expect(createProductMock).not.toHaveBeenCalled()
  })

  it('ignores a second Save while the SKU code check is still running', async () => {
    previewMock.mockReturnValue(new Promise(() => {}))
    const user = userEvent.setup()
    await renderForm()

    const code = screen.getByLabelText('Code')
    await user.clear(code)
    await user.type(code, 'BAJU')
    const save = screen.getByRole('button', { name: 'Save product' }) as HTMLButtonElement
    await user.click(save)
    await user.click(save)

    expect(save.disabled).toBe(true)
    expect(previewMock).toHaveBeenCalledTimes(1)
  })
})
