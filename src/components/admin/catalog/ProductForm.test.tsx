// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import type { AdminProductDetail, CategoryView, UomView } from '~/modules/catalog/shared'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { ModifierGroupsEditor } from '../fnb/ModifierGroupsEditor'
import { RecipeEditor } from '../fnb/RecipeEditor'
import { ProductAvailabilityTab } from './ProductAvailabilityTab'
import { ProductForm } from './ProductForm'
import { ProductPricesTab } from './ProductPricesTab'

const updateProductMock = vi.fn()
const saveRecipeMock = vi.fn()
const clearRecipesMock = vi.fn()
const unlinkModifierMock = vi.fn()

vi.mock('~/functions/catalog/catalog-write.fn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/functions/catalog/catalog-write.fn')>()
  return {
    ...actual,
    updateProductFn: (...args: Parameters<typeof actual.updateProductFn>) =>
      updateProductMock(...args),
  }
})

vi.mock('~/functions/catalog/recipe.fn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/functions/catalog/recipe.fn')>()
  return {
    ...actual,
    getRecipeForMenuSkuFn: async () => ({
      menuSkuId: 's1',
      items: [
        {
          id: 'ri1',
          menuSkuId: 's1',
          ingredientSkuId: 'ing1',
          ingredientSkuCode: 'GULA',
          ingredientProductName: 'Gula Aren',
          ingredientVariantLabel: null,
          ingredientTrackStock: true,
          uomCode: 'gr',
          qty: '15.0000',
          estimatedUnitCost: null,
          estimatedLineCost: null,
        },
      ],
      estimatedTotalCost: null,
      warnings: [],
    }),
    searchIngredientOptionsFn: async () => ({ items: [], hasMore: false, exactSkuId: null }),
    saveRecipeFn: (...args: Parameters<typeof actual.saveRecipeFn>) => saveRecipeMock(...args),
    clearRecipesFn: (...args: Parameters<typeof actual.clearRecipesFn>) => clearRecipesMock(...args),
  }
})

vi.mock('~/functions/catalog/modifier.fn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/functions/catalog/modifier.fn')>()
  return {
    ...actual,
    listModifierGroupsFn: async () => [],
    listProductModifierGroupsFn: async () => [
      {
        linkId: 'lnk1',
        modifierGroupId: 'mg1',
        name: 'Toppings',
        selectionType: 'MULTI' as const,
        minSelect: 0,
        maxSelect: 2,
        isActive: true,
        sortOrder: 0,
        negativeDeltaWarning: false,
        linkedProductCount: 1,
        productSkusWithoutRecipe: 0,
        costVisible: true,
        modifiers: [
          {
            id: 'm1',
            modifierGroupId: 'mg1',
            name: 'Boba',
            priceDelta: 5000,
            sortOrder: 0,
            isActive: true,
            version: 1,
            unavailableOutletIds: [],
            isDefault: false,
            maxQty: 1,
            overrideSkuCount: 0,
            ingredients: [],
          },
        ],
      },
    ],
    unlinkModifierGroupProductFn: (
      ...args: Parameters<typeof actual.unlinkModifierGroupProductFn>
    ) => unlinkModifierMock(...args),
  }
})

async function wrap(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  )
}

const CATEGORIES: CategoryView[] = [
  { id: 'c1', name: 'Minuman', parentId: null, sortOrder: 0, taxCode: null },
]
const UOMS: UomView[] = [
  { id: 'u1', code: 'PCS', name: 'Pieces', allowFraction: false },
]

function makeDetail(overrides: Partial<AdminProductDetail['product']> = {}, counts?: { recipes?: number; modifiers?: number }): AdminProductDetail {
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

describe('ProductForm type change & businessType UI', () => {
  beforeEach(async () => {
    await changeLocale('en-US')
    updateProductMock.mockReset()
    updateProductMock.mockResolvedValue({ ok: true, data: {} })
    saveRecipeMock.mockReset()
    clearRecipesMock.mockReset()
    clearRecipesMock.mockResolvedValue({ ok: true, data: null })
    saveRecipeMock.mockResolvedValue({
      ok: true,
      data: { menuSkuId: 's1', items: [], estimatedTotalCost: null, warnings: [] },
    })
    unlinkModifierMock.mockReset()
    unlinkModifierMock.mockResolvedValue({ ok: true, data: undefined })
  })

  afterEach(() => {
    cleanup()
  })

  it('asks confirmation before saving a type change from MENU_FNB to RETAIL and respects Cancel', async () => {
    const user = userEvent.setup()
    await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={makeDetail({ productType: 'MENU_FNB' }, { recipes: 2, modifiers: 1 })}
        categories={CATEGORIES}
        uoms={UOMS}
        businessType="BOTH"
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )

    await user.click(screen.getByRole('radio', { name: 'Retail' }))
    await user.click(screen.getByRole('button', { name: 'Save product' }))

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText(/2 recipe items and 1 modifier links/i)).toBeTruthy()
    expect(updateProductMock).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(updateProductMock).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Save product' }))
    await user.click(screen.getByRole('button', { name: 'Change type & save' }))

    expect(updateProductMock).toHaveBeenCalledTimes(1)
    expect(updateProductMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ productType: 'RETAIL' }),
      }),
    )
  })

  it('sends MENU_FNB after confirming change from RETAIL', async () => {
    const user = userEvent.setup()
    await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={makeDetail({ productType: 'RETAIL' }, { recipes: 1, modifiers: 0 })}
        categories={CATEGORIES}
        uoms={UOMS}
        businessType="BOTH"
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )

    await user.click(screen.getByRole('radio', { name: 'Menu F&B' }))
    await user.click(screen.getByRole('button', { name: 'Save product' }))

    expect(screen.getByText(/Stored data that will reactivate: 1 recipe items/i)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Change type & save' }))

    expect(updateProductMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ productType: 'MENU_FNB' }),
      }),
    )
  })

  it('links Cancel back to the page the member came from, or to the product list', async () => {
    const fromList = await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={makeDetail()}
        back="/acme/admin/catalog?q=kopi"
        categories={CATEGORIES}
        uoms={UOMS}
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )
    expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe(
      '/acme/admin/catalog?q=kopi',
    )
    fromList.unmount()

    await wrap(
      <ProductForm
        tenantSlug="acme"
        categories={CATEGORIES}
        uoms={UOMS}
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )
    expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe(
      '/acme/admin/catalog',
    )
  })

  it('hides the type choice on RETAIL tenant for RETAIL products, but keeps it on existing MENU_FNB products', async () => {
    const retailView = await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={makeDetail({ productType: 'RETAIL' })}
        categories={CATEGORIES}
        uoms={UOMS}
        businessType="RETAIL"
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )
    expect(screen.queryByRole('radio', { name: 'Retail' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'Menu F&B' })).toBeNull()
    retailView.unmount()

    await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={makeDetail({ productType: 'MENU_FNB' })}
        categories={CATEGORIES}
        uoms={UOMS}
        businessType="RETAIL"
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )
    expect(screen.getByRole('radio', { name: 'Retail' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Menu F&B' })).toBeTruthy()
  })

  it('shows dormant Modifiers and Recipe tabs only when RETAIL product still stores dormant rows, and hides edit actions on RETAIL tenant', async () => {
    const emptyRetail = await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={makeDetail({ productType: 'RETAIL' }, { recipes: 0, modifiers: 0 })}
        categories={CATEGORIES}
        uoms={UOMS}
        businessType="BOTH"
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )
    expect(screen.queryByRole('tab', { name: 'Modifiers' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Recipe' })).toBeNull()
    emptyRetail.unmount()

    const dormantRetail = await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={makeDetail({ productType: 'RETAIL' }, { recipes: 2, modifiers: 1 })}
        categories={CATEGORIES}
        uoms={UOMS}
        businessType="BOTH"
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )
    expect(screen.getByRole('tab', { name: 'Modifiers' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Recipe' })).toBeTruthy()
    dormantRetail.unmount()

    await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={makeDetail({ productType: 'MENU_FNB' })}
        categories={CATEGORIES}
        uoms={UOMS}
        businessType="RETAIL"
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )
    expect(screen.getByRole('tab', { name: 'Modifiers' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Recipe' })).toBeTruthy()
  })

  it('renders dormant and readOnly modes in ModifierGroupsEditor and RecipeEditor', async () => {
    const user = userEvent.setup()

    const modDormant = await wrap(
      <ModifierGroupsEditor tenantSlug="acme" productId="p1" canEdit={true} mode="dormant" />,
    )
    expect(await screen.findByText('Toppings')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/Retail product/i)
    expect(screen.queryByRole('button', { name: /New Group/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Add Option/i })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Unlink' }))
    const unlinkDialog = await screen.findByRole('alertdialog')
    await user.click(within(unlinkDialog).getByRole('button', { name: 'Unlink group' }))
    await waitFor(() =>
      expect(unlinkModifierMock).toHaveBeenCalledWith({
        data: { modifierGroupId: 'mg1', productId: 'p1' },
      }),
    )
    modDormant.unmount()

    const modReadOnly = await wrap(
      <ModifierGroupsEditor tenantSlug="acme" productId="p1" canEdit={true} mode="readOnly" />,
    )
    expect(await screen.findByText('Toppings')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Unlink' })).toBeNull()
    expect(screen.queryByRole('button', { name: /New Group/i })).toBeNull()
    modReadOnly.unmount()

    const recDormant = await wrap(
      <RecipeEditor tenantSlug="acme" detail={makeDetail({ productType: 'RETAIL' })} canEdit={true} mode="dormant" />,
    )
    expect(await screen.findByText('Gula Aren')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/Retail product/i)
    expect(screen.queryByRole('button', { name: 'Save Recipe' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Delete recipe' }))
    const confirmDialog = screen.getByRole('dialog')
    expect(confirmDialog).toBeTruthy()
    await user.click(within(confirmDialog).getByRole('button', { name: 'Delete recipe' }))
    expect(clearRecipesMock).toHaveBeenCalledWith({
      data: { menuSkuIds: ['s1'] },
    })
    recDormant.unmount()
  })

  it('shows isSellable switch only for RETAIL and shows notSellableBanner in Price and Availability tabs', async () => {
    const retailView = await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={makeDetail({ productType: 'RETAIL', isSellable: false })}
        categories={CATEGORIES}
        uoms={UOMS}
        businessType="BOTH"
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )
    expect(screen.getByRole('switch', { name: 'Sold at the register' })).toBeTruthy()
    retailView.unmount()

    const menuView = await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={makeDetail({ productType: 'MENU_FNB', isSellable: true })}
        categories={CATEGORIES}
        uoms={UOMS}
        businessType="BOTH"
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )
    expect(screen.queryByRole('switch', { name: 'Sold at the register' })).toBeNull()
    menuView.unmount()

    const nonSellableDetail = makeDetail({ productType: 'RETAIL', isSellable: false })
    const prices = await wrap(
      <ProductPricesTab
        tenantSlug="acme"
        detail={nonSellableDetail}
        uoms={UOMS}
        canEditDefault={true}
        scopedOutletIds={null}
      />,
    )
    expect(prices.container.querySelector('[role="status"]')?.textContent).toMatch(
      /not sold at the register/i,
    )
    prices.unmount()

    const avail = await wrap(
      <ProductAvailabilityTab
        tenantSlug="acme"
        detail={nonSellableDetail}
        scopedOutletIds={null}
      />,
    )
    expect(avail.container.querySelector('[role="status"]')?.textContent).toMatch(
      /not sold at the register/i,
    )
    avail.unmount()
  })

  it('leaves Category and Base UOM unselected on a new product even when options exist', async () => {
    const user = userEvent.setup()
    await wrap(
      <ProductForm
        tenantSlug="acme"
        categories={CATEGORIES}
        uoms={UOMS}
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )

    expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent('Choose category')
    expect(screen.getByRole('combobox', { name: 'Base UOM' })).toHaveTextContent('Choose base UOM')

    await user.type(screen.getByLabelText(/Product name/i), 'Teh Botol')
    await user.type(screen.getByLabelText(/^Code$/i), 'TEH-01')
    await user.click(screen.getByRole('button', { name: 'Save product' }))

    expect(screen.getByText(/Select Category first/i)).toBeTruthy()
    expect(screen.getByText(/Select Base UOM first/i)).toBeTruthy()
  })
})
