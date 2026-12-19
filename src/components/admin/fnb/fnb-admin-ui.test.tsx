// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import axe from 'axe-core'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import type { AdminProductDetail } from '~/modules/catalog/shared'
import { createModifierGroupFn } from '~/functions/catalog/modifier.fn'
import { changeLocale } from '~/i18n'
import { ModifierDialog } from './ModifierDialog'
import { ModifierGroupsEditor } from './ModifierGroupsEditor'
import { RecipeEditor } from './RecipeEditor'
import { TablesTable } from './TablesTable'

vi.mock('~/functions/fnb/tables.fn', () => ({
  createTableFn: vi.fn(),
  updateTableFn: vi.fn(),
  deleteOrDeactivateTableFn: vi.fn(),
}))

vi.mock('~/functions/catalog/modifier.fn', () => ({
  listModifierGroupsFn: vi.fn(async () => [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      name: 'Level Pedas',
      selectionType: 'SINGLE',
      minSelect: 0,
      maxSelect: 1,
      isActive: true,
      version: 1,
      deletedAt: null,
      modifiers: [],
      linkedProductCount: 0,
    },
  ]),
  listProductModifierGroupsFn: vi.fn(async () => [
    {
      linkId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
      modifierGroupId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      name: 'Topping',
      selectionType: 'MULTI',
      minSelect: 0,
      maxSelect: 2,
      isActive: true,
      sortOrder: 0,
      negativeDeltaWarning: true,
      modifiers: [
        {
          id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
          modifierGroupId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
          name: 'Tanpa Acar',
          priceDelta: -5000,
          isActive: true,
          sortOrder: 0,
          version: 1,
          deletedAt: null,
          ingredients: [],
        },
      ],
    },
  ]),
  createModifierGroupFn: vi.fn(),
  updateModifierGroupFn: vi.fn(),
  deleteModifierGroupFn: vi.fn(),
  createModifierFn: vi.fn(),
  updateModifierFn: vi.fn(),
  deleteModifierFn: vi.fn(),
  linkModifierGroupProductFn: vi.fn(),
  unlinkModifierGroupProductFn: vi.fn(),
}))

vi.mock('~/functions/catalog/recipe.fn', () => ({
  getRecipeForMenuSkuFn: vi.fn(async () => ({
    menuSkuId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
    items: [
      {
        id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
        menuSkuId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
        ingredientSkuId: 'ffffffff-ffff-4fff-8fff-fffffffffff1',
        ingredientSkuCode: 'RAW-BERAS',
        ingredientProductName: 'Beras Putih',
        ingredientVariantLabel: null,
        ingredientTrackStock: true,
        uomCode: 'kg',
        qty: '0.2000',
        estimatedUnitCost: 15000,
        estimatedLineCost: 3000,
      },
      {
        id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2',
        menuSkuId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
        ingredientSkuId: 'ffffffff-ffff-4fff-8fff-fffffffffff2',
        ingredientSkuCode: 'NON-GARAM',
        ingredientProductName: 'Garam Dapur',
        ingredientVariantLabel: null,
        ingredientTrackStock: false,
        uomCode: 'gr',
        qty: '2',
        estimatedUnitCost: null,
        estimatedLineCost: null,
      },
    ],
    estimatedTotalCost: null,
    warnings: [],
  })),
  searchIngredientOptionsFn: vi.fn(async () => ({
    items: [
      {
        skuId: 'ffffffff-ffff-4fff-8fff-fffffffffff3',
        skuCode: 'RAW-TELUR',
        variantLabel: null,
        productId: '99999999-9999-4999-8999-999999999993',
        productName: 'Telur Ayam',
        productType: 'RETAIL',
        trackStock: true,
        taxable: true,
        baseUomId: '99999999-9999-4999-8999-999999999990',
        baseUomCode: 'pcs',
        uoms: [{ uomId: '99999999-9999-4999-8999-999999999990', uomCode: 'pcs', factor: '1', isBase: true }],
        hasDormantRecipe: false,
      },
      {
        skuId: 'ffffffff-ffff-4fff-8fff-fffffffffff1',
        skuCode: 'RAW-BERAS',
        variantLabel: null,
        productId: '99999999-9999-4999-8999-999999999991',
        productName: 'Beras Putih',
        productType: 'RETAIL',
        trackStock: true,
        taxable: true,
        baseUomId: '99999999-9999-4999-8999-999999999990',
        baseUomCode: 'pcs',
        uoms: [{ uomId: '99999999-9999-4999-8999-999999999990', uomCode: 'pcs', factor: '1', isBase: true }],
        hasDormantRecipe: false,
      },
    ],
    hasMore: false,
    exactSkuId: null,
  })),
  saveRecipeFn: vi.fn(),
}))

function renderWithProviders(ui: ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
})

describe('Admin F5 F&B UI components', () => {
  it('renders TablesTable with active/in-use badges and disabled delete on open bill, passing axe', async () => {
    const { container } = renderWithProviders(
      <TablesTable
        tenantSlug="acme"
        outlets={[
          {
            id: '11111111-1111-4111-8111-111111111111',
            code: 'OUT-01',
            name: 'Cabang Pusat',
          },
        ]}
        tables={[
          {
            id: '22222222-2222-4222-8222-222222222221',
            outletId: '11111111-1111-4111-8111-111111111111',
            code: 'M01',
            area: 'Indoor',
            capacity: 4,
            sortOrder: 1,
            isActive: true,
            hasOpenBill: true,
            hasAnyBill: true,
          },
        ]}
      />,
    )

    expect(screen.getAllByText('M01').length).toBeGreaterThan(0)
    const disableBtn = screen.getByRole('button', { name: /nonaktifkan/i })
    expect((disableBtn as HTMLButtonElement).disabled).toBe(true)

    const results = await axe.run(container)
    expect(results.violations).toEqual([])
  })

  it('renders ModifierGroupsEditor with negative-delta warning and passes axe', async () => {
    const { container } = renderWithProviders(
      <ModifierGroupsEditor
        tenantSlug="acme"
        productId="77777777-7777-4777-8777-777777777771"
        canEdit={true}
      />,
    )

    await waitFor(() => expect(screen.getByText('Topping')).toBeTruthy())
    expect(screen.getByRole('status')).toBeTruthy()
    expect(screen.getByText('Tanpa Acar')).toBeTruthy()

    const results = await axe.run(container)
    expect(results.violations).toEqual([])
  })

  it('shows group dialog errors under the fields and does not save', async () => {
    renderWithProviders(
      <ModifierGroupsEditor
        tenantSlug="acme"
        productId="77777777-7777-4777-8777-777777777771"
        canEdit={true}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Grup Baru' }))
    fireEvent.change(screen.getByLabelText('Minimal pilih'), { target: { value: '3' } })
    fireEvent.change(screen.getByLabelText('Maksimal pilih'), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }))

    expect(screen.getByText('Maksimal tidak boleh lebih kecil dari minimal.')).toBeTruthy()
    expect(screen.getByLabelText('Nama grup').getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(screen.getByLabelText('Nama grup'))
    expect(createModifierGroupFn).not.toHaveBeenCalled()
  })

  it('renders RecipeEditor with ingredient rows and untracked stock warning, passing axe', async () => {
    const detail = {
      product: {
        id: '77777777-7777-4777-8777-777777777771',
        name: 'Nasi Goreng',
        productType: 'MENU_FNB',
      },
      skus: [
        {
          id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
          skuCode: 'NSG-01',
          deletedAt: null,
        },
      ],
    } as unknown as AdminProductDetail

    const { container } = renderWithProviders(
      <RecipeEditor tenantSlug="acme" detail={detail} canEdit={true} />,
    )

    await waitFor(() => expect(screen.getByText('Beras Putih')).toBeTruthy())
    expect(screen.getByText('Garam Dapur')).toBeTruthy()
    expect(screen.getByRole('status')).toBeTruthy()

    const results = await axe.run(container)
    expect(results.violations).toEqual([])
  })

  it('adds ingredients through the picker dialog and locks the ones already on the recipe', async () => {
    await changeLocale('en-US')
    const detail = {
      product: {
        id: '77777777-7777-4777-8777-777777777771',
        name: 'Nasi Goreng',
        productType: 'MENU_FNB',
      },
      skus: [{ id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', skuCode: 'NSG-01', deletedAt: null }],
    } as unknown as AdminProductDetail

    renderWithProviders(<RecipeEditor tenantSlug="acme" detail={detail} canEdit={true} />)
    await waitFor(() => expect(screen.getByText('Beras Putih')).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: 'Add Ingredient' }))
    const picker = await screen.findByRole('dialog', { name: 'Choose ingredients' })

    // The ingredient that is already on the recipe is locked; the other one can be ticked.
    const beras = await within(picker).findByRole('checkbox', { name: 'Beras Putih (RAW-BERAS)' })
    expect(beras.hasAttribute('disabled') || beras.getAttribute('data-disabled') !== null).toBe(true)
    fireEvent.click(within(picker).getByRole('checkbox', { name: 'Telur Ayam (RAW-TELUR)' }))
    fireEvent.click(within(picker).getByRole('button', { name: 'Add (1)' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByText('Telur Ayam')).toBeTruthy()
  })

  it('ModifierDialog adds ingredients through the picker and changes one with the single picker', async () => {
    await changeLocale('en-US')
    renderWithProviders(
      <ModifierDialog
        open
        onOpenChange={() => undefined}
        tenantSlug="acme"
        productId="77777777-7777-4777-8777-777777777771"
        groupId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1"
        editing={null}
      />,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Add Ingredient' }))
    const addPicker = await screen.findByRole('dialog', { name: 'Choose ingredients' })
    fireEvent.click(await within(addPicker).findByRole('checkbox', { name: 'Telur Ayam (RAW-TELUR)' }))
    fireEvent.click(within(addPicker).getByRole('button', { name: 'Add (1)' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Choose ingredients' })).toBeNull())
    expect(screen.getByText('Telur Ayam (RAW-TELUR) — pcs')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    const replacePicker = await screen.findByRole('dialog', { name: 'Change item' })
    fireEvent.click(await within(replacePicker).findByText('Beras Putih'))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Change item' })).toBeNull())
    expect(screen.getByText('Beras Putih (RAW-BERAS) — pcs')).toBeTruthy()
  })

  it('shows comma guidance and disables Save in RecipeEditor when typing dot-decimal under id-ID', async () => {
    await changeLocale('id-ID')
    try {
      const detail = {
        product: {
          id: '77777777-7777-4777-8777-777777777771',
          name: 'Nasi Goreng',
          productType: 'MENU_FNB',
        },
        skus: [
          {
            id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
            skuCode: 'NSG-01',
            deletedAt: null,
          },
        ],
      } as unknown as AdminProductDetail

      renderWithProviders(<RecipeEditor tenantSlug="acme" detail={detail} canEdit={true} />)

      const input = await screen.findByLabelText(/Takaran .*Beras Putih/)
      fireEvent.change(input, { target: { value: '1.5' } })

      expect(await screen.findByText('Gunakan koma untuk desimal (mis. 1,5).')).toBeTruthy()
      expect((screen.getByRole('button', { name: 'Simpan Resep' }) as HTMLButtonElement).disabled).toBe(true)
    } finally {
      await changeLocale('en-US')
    }
  })
})
