// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import type { CategoryView, UomView } from '~/modules/catalog/shared'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { CategoryManager } from './CategoryManager'
import { ProductForm } from './ProductForm'

let dualTaxOutletMock = true
const saveCategoryMock = vi.fn()

vi.mock('~/functions/catalog/catalog-read.fn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/functions/catalog/catalog-read.fn')>()
  return {
    ...actual,
    getDualTaxStateFn: async () => ({ hasDualTaxOutlet: dualTaxOutletMock }),
    findProductsByNameFn: async () => ({ total: 0, firstCode: null }),
    suggestProductCodeFn: async () => ({ code: 'MIN-0001' }),
  }
})

vi.mock('~/functions/catalog/catalog-write.fn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/functions/catalog/catalog-write.fn')>()
  return {
    ...actual,
    saveCategoryFn: (...args: Parameters<typeof actual.saveCategoryFn>) => saveCategoryMock(...args),
  }
})

const CATEGORIES: CategoryView[] = [
  { id: 'c1', parentId: null, name: 'Minuman', sortOrder: 0, taxCode: 'PB1' },
]
const UOMS: UomView[] = [{ id: 'u1', code: 'PCS', name: 'Pieces', allowFraction: false }]

async function wrap(ui: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  )
}

describe('CategoryManager & ProductInfoFields dual-tax UI (Phase 17)', () => {
  beforeEach(async () => {
    await changeLocale('id-ID')
    dualTaxOutletMock = true
    saveCategoryMock.mockReset()
    saveCategoryMock.mockResolvedValue({ ok: true, id: 'c2' })
  })

  afterEach(() => {
    cleanup()
  })

  it('requires tax on top-level category when hasDualTaxOutlet=true and submits taxCode when chosen', async () => {
    const user = userEvent.setup()
    await wrap(<CategoryManager tenantSlug="demo" categories={CATEGORIES} canManage={true} />)

    await waitFor(() => expect(screen.getByLabelText(/Pajak kategori/i)).toBeTruthy())
    await user.type(screen.getByLabelText(/Nama kategori/i), 'Makanan')
    await user.click(screen.getByRole('button', { name: /Tambah kategori/i }))

    expect(screen.getByText(/Pilih pajak untuk kategori utama\./i)).toBeTruthy()
    expect(saveCategoryMock).not.toHaveBeenCalled()

    await user.click(screen.getByLabelText(/Pajak kategori/i))
    await user.click(await screen.findByRole('option', { name: 'PB1' }))
    await user.click(screen.getByRole('button', { name: /Tambah kategori/i }))

    await waitFor(() => expect(saveCategoryMock).toHaveBeenCalledTimes(1))
    expect(saveCategoryMock.mock.calls[0]![0]).toEqual({
      data: { name: 'Makanan', parentId: null, sortOrder: 1, taxCode: 'PB1' },
    })
  })

  it('lists subcategories under their parent and edits in a dialog', async () => {
    const user = userEvent.setup()
    const tree: CategoryView[] = [
      ...CATEGORIES,
      { id: 'c3', parentId: null, name: 'Makanan', sortOrder: 1, taxCode: 'PB1' },
      { id: 'c4', parentId: 'c1', name: 'Kopi', sortOrder: 2, taxCode: null },
    ]
    await wrap(<CategoryManager tenantSlug="demo" categories={tree} canManage={true} />)

    const rows = screen.getAllByRole('listitem')
    expect(rows.map((row) => row.textContent?.match(/^(Minuman|Kopi|Makanan)/)?.[1])).toEqual([
      'Minuman',
      'Kopi',
      'Makanan',
    ])
    expect(within(rows[1]!).getByText('Sub kategori dari Minuman')).toHaveClass('sr-only')

    await user.click(within(rows[1]!).getByRole('button', { name: 'Ubah' }))
    const dialog = within(screen.getByRole('dialog'))
    const name = dialog.getByLabelText(/Nama kategori/i)
    expect(name).toHaveValue('Kopi')
    await user.type(name, ' Susu')
    await user.click(dialog.getByRole('button', { name: 'Simpan' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(saveCategoryMock.mock.calls[0]![0]).toEqual({
      data: { id: 'c4', name: 'Kopi Susu', parentId: 'c1', taxCode: null },
    })
    expect(screen.getByLabelText(/Nama kategori/i)).toHaveValue('')
  })

  it('allows top-level category without tax when hasDualTaxOutlet=false', async () => {
    dualTaxOutletMock = false
    const user = userEvent.setup()
    await wrap(<CategoryManager tenantSlug="demo" categories={CATEGORIES} canManage={true} />)

    await user.type(screen.getByLabelText(/Nama kategori/i), 'Umum')
    await user.click(screen.getByRole('button', { name: /Tambah kategori/i }))

    await waitFor(() => expect(saveCategoryMock).toHaveBeenCalledTimes(1))
    expect(saveCategoryMock.mock.calls[0]![0]).toEqual({
      data: { name: 'Umum', parentId: null, sortOrder: 1, taxCode: null },
    })
  })

  it('shows Product tax override only when hasDualTaxOutlet=true and displays inherited category tax', async () => {
    dualTaxOutletMock = false
    const { unmount } = await wrap(
      <ProductForm
        tenantSlug="demo"
        categories={CATEGORIES}
        uoms={UOMS}
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )
    expect(screen.queryByLabelText(/Pajak khusus produk/i)).toBeNull()
    unmount()

    dualTaxOutletMock = true
    await wrap(
      <ProductForm
        tenantSlug="demo"
        categories={CATEGORIES}
        uoms={UOMS}
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )
    const select = await screen.findByLabelText(/Pajak khusus produk/i)
    expect(select).toBeTruthy()
    const user = userEvent.setup()
    await user.click(screen.getByLabelText(/^Kategori/i))
    await user.click(await screen.findByRole('option', { name: 'Minuman' }))
    expect(screen.getByText(/Ikuti kategori \(PB1\)/i)).toBeTruthy()
  })
})
