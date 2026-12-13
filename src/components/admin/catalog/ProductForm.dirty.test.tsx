// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import type { AdminProductDetail, CategoryView, UomView } from '~/modules/catalog/shared'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { ProductForm } from './ProductForm'

const CATEGORIES: CategoryView[] = [
  { id: 'c1', name: 'Minuman', parentId: null, sortOrder: 0, taxCode: null },
]
const UOMS: UomView[] = [
  { id: 'u1', code: 'PCS', name: 'Pieces', allowFraction: false },
]

function makeDetail(
  overrides: Partial<AdminProductDetail['product']> = {},
  counts?: { recipes?: number; modifiers?: number },
): AdminProductDetail {
  return {
    product: {
      id: 'p1',
      categoryId: 'c1',
      code: 'KOPI',
      name: 'Kopi Susu',
      productType: 'MENU_FNB',
      hasVariants: false,
      baseUomId: 'u1',
      trackStock: false,
      taxable: true,
      taxCode: null,
      isActive: true,
      isOpenPrice: false,
      isSellable: true,
      sortOrder: 0,
      ...overrides,
    },
    attributes: [],
    skus: [
      {
        id: 's1',
        productId: 'p1',
        skuCode: 'KOPI',
        variantLabel: null,
        isDefault: true,
        isActive: true,
        sortOrder: 0,
      },
    ],
    skuAttributeLinks: [],
    skuUoms: [{ id: 'su1', skuId: 's1', uomId: 'u1', conversionFactor: '1', isBase: true }],
    barcodes: [],
    prices: [],
    availability: [],
    outlets: [],
    recipeItemCount: counts?.recipes ?? 0,
    modifierGroupLinkCount: counts?.modifiers ?? 0,
  }
}

async function wrap(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
    { url: '/acme/admin/catalog/p1', tenant: { id: 'T1', slug: 'acme', name: 'Acme' } },
  )
}

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

describe('ProductForm unsaved changes', () => {
  it('does not warn when nothing changed', async () => {
    const { router } = await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={makeDetail()}
        categories={CATEGORIES}
        uoms={UOMS}
        canEditMaster
        canManageTenantWide
        scopedOutletIds={null}
      />,
    )
    await router.navigate({ href: '/acme/admin/settings' })
    await waitFor(() => expect(router.state.location.pathname).toBe('/acme/admin/settings'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('warns before leaving with an edited name and stays on cancel', async () => {
    const user = userEvent.setup()
    const { router } = await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={makeDetail()}
        categories={CATEGORIES}
        uoms={UOMS}
        canEditMaster
        canManageTenantWide
        scopedOutletIds={null}
      />,
    )
    const nameInput = screen.getByDisplayValue('Kopi Susu')
    await user.clear(nameInput)
    await user.type(nameInput, 'Kopi Hitam')
    void router.navigate({ href: '/acme/admin/settings' })
    expect(await screen.findByRole('alertdialog', { name: 'Perubahan belum disimpan' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Tetap di halaman ini' }))
    expect(router.state.location.pathname).toBe('/acme/admin/catalog/p1')
  })

  it('lets the member switch tabs with an edited Info form (the Info state survives tab changes)', async () => {
    const user = userEvent.setup()
    const { router } = await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={makeDetail()}
        categories={CATEGORIES}
        uoms={UOMS}
        canEditMaster
        canManageTenantWide
        scopedOutletIds={null}
      />,
    )
    await user.type(screen.getByDisplayValue('Kopi Susu'), ' X')
    await user.click(screen.getByRole('tab', { name: 'Harga' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(router.state.location.pathname).toBe('/acme/admin/catalog/p1')
  })
})
