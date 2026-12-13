// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

describe('ProductForm controlled tabs', () => {
  it('shows the tab given by activeTab', async () => {
    await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={makeDetail()}
        categories={CATEGORIES}
        uoms={UOMS}
        canEditMaster
        canManageTenantWide
        scopedOutletIds={null}
        activeTab="variants"
        onTabChange={vi.fn()}
      />,
    )
    expect(screen.getByRole('tab', { name: 'Varian & SKU' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tab', { name: 'Info' }).getAttribute('aria-selected')).toBe('false')
  })

  it('reports the picked tab and does not change by itself', async () => {
    const user = userEvent.setup()
    const onTabChange = vi.fn()
    await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={makeDetail()}
        categories={CATEGORIES}
        uoms={UOMS}
        canEditMaster
        canManageTenantWide
        scopedOutletIds={null}
        activeTab="info"
        onTabChange={onTabChange}
      />,
    )
    await user.click(screen.getByRole('tab', { name: 'Harga' }))
    expect(onTabChange).toHaveBeenCalledWith('prices')
    expect(screen.getByRole('tab', { name: 'Info' }).getAttribute('aria-selected')).toBe('true')
  })

  it('keeps its own tab state when uncontrolled', async () => {
    const user = userEvent.setup()
    await wrap(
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
    await user.click(screen.getByRole('tab', { name: 'Harga' }))
    expect(screen.getByRole('tab', { name: 'Harga' }).getAttribute('aria-selected')).toBe('true')
  })
})
