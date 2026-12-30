// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { AvailabilityMatrix } from '~/components/admin/availability/AvailabilityMatrix'
import { FeatureFlagsPanel } from '~/components/admin/features/FeatureFlagsPanel'
import { PriceMatrix } from '~/components/admin/prices/PriceMatrix'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import type { FeatureFlagDefinition } from '~/lib/feature-flags'
import {
  type AdminProductDetail,
  type AdminProductListItem,
  type AvailabilityMatrixResult,
  type CategoryView,
  type PriceMatrixResult,
  type UomView,
} from '~/modules/catalog/shared'
import { CatalogExportDialog } from './CatalogExportDialog'
import { ImportWizard } from './ImportWizard'
import { ProductForm } from './ProductForm'
import { ProductTable } from './ProductTable'
import { UomBarcodeTab } from './UomBarcodeTab'
import { UomFactorDialog } from './UomFactorDialog'
import { VariantsTab } from './VariantsTab'

const previewConvertToSingleMock = vi.fn()
const previewImportMock = vi.fn()
const saveVariantsMock = vi.fn(async (..._args: unknown[]) => ({ ok: true as const }))
const saveSkuUomsMock = vi.fn(async (..._args: unknown[]) => ({ ok: true as const, data: {} }))

vi.mock('~/functions/catalog/catalog-write.fn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/functions/catalog/catalog-write.fn')>()
  return {
    ...actual,
    saveVariantsFn: ((...args: unknown[]) => saveVariantsMock(...args)) as typeof actual.saveVariantsFn,
    saveSkuUomsFn: ((...args: unknown[]) => saveSkuUomsMock(...args)) as typeof actual.saveSkuUomsFn,
  }
})

vi.mock('~/functions/catalog/catalog-import.fn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/functions/catalog/catalog-import.fn')>()
  return {
    ...actual,
    previewImportFn: (...args: Parameters<typeof actual.previewImportFn>) =>
      previewImportMock(...args),
  }
})

vi.mock('~/functions/catalog/catalog-read.fn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/functions/catalog/catalog-read.fn')>()
  return {
    ...actual,
    previewConvertToSingleFn: (...args: Parameters<typeof actual.previewConvertToSingleFn>) =>
      previewConvertToSingleMock(...args),
    getDualTaxStateFn: vi.fn(async () => ({ hasDualTaxOutlet: false })),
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

beforeEach(async () => {
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

const CATEGORIES: CategoryView[] = [
  { id: 'c1', parentId: null, name: 'Beverages', sortOrder: 0, taxCode: null },
]

const UOMS: UomView[] = [
  { id: 'u1', code: 'pcs', name: 'Pieces', allowFraction: false },
]

describe('catalog admin UI components (jsdom + axe)', () => {
  it('ProductTable renders rows with price range, availability, and 0 axe violations', async () => {
    const rows: AdminProductListItem[] = [
      {
        id: 'p1',
        code: 'KP-1',
        name: 'Kopi Aren',
        categoryId: 'c1',
        categoryPath: 'Beverages',
        productType: 'MENU_FNB',
        skuCount: 2,
        priceRange: { min: 15000, max: 20000 },
        availability: { available: 2, total: 3 },
        isActive: true,
        isSellable: true,
        matched: null,
      },
      {
        id: 'p-not-sellable',
        code: 'ING-1',
        name: 'Biji Kopi',
        categoryId: 'c1',
        categoryPath: 'Beverages',
        productType: 'RETAIL',
        skuCount: 1,
        priceRange: null,
        availability: { available: 3, total: 3 },
        isActive: true,
        isSellable: false,
        matched: null,
      },
    ]

    const { container } = await wrap(<ProductTable sort={null} onSortChange={() => undefined} rows={rows} />)
    expect(screen.getAllByText('Kopi Aren').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('2/3 outlets').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Not sold').length).toBeGreaterThanOrEqual(1)

    const axeRes = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(axeRes.violations).toEqual([])
  })

  it('ProductTable explains a barcode match under the product code and flags an inactive SKU', async () => {
    const base: AdminProductListItem = {
      id: 'p1',
      code: 'KAOS',
      name: 'Kaos Polos',
      categoryId: 'c1',
      categoryPath: 'Beverages',
      productType: 'RETAIL',
      skuCount: 2,
      priceRange: null,
      availability: { available: 2, total: 2 },
      isActive: true,
      isSellable: true,
      matched: {
        skuId: 's2',
        skuCode: 'KAOS-M',
        variantLabel: 'M',
        skuIsActive: false,
        barcode: 'Kaos-M-001',
        uomCode: 'pcs',
      },
    }
    await wrap(<ProductTable sort={null} onSortChange={() => undefined} rows={[base]} />)
    expect(screen.getAllByText('Match: KAOS-M · Kaos-M-001 · pcs').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Inactive').length).toBeGreaterThanOrEqual(1)
  })

  it('ProductTable shows no hint when nothing is left to explain', async () => {
    const row: AdminProductListItem = {
      id: 'p2',
      code: 'TOPI',
      name: 'Topi Rimba',
      categoryId: 'c1',
      categoryPath: 'Beverages',
      productType: 'RETAIL',
      skuCount: 1,
      priceRange: null,
      availability: { available: 1, total: 1 },
      isActive: true,
      isSellable: true,
      matched: {
        skuId: 's3',
        skuCode: 'TOPI',
        variantLabel: null,
        skuIsActive: true,
        barcode: null,
        uomCode: null,
      },
    }
    await wrap(<ProductTable sort={null} onSortChange={() => undefined} rows={[row]} />)
    expect(screen.queryByText(/^Match:/)).toBeNull()
  })

  it('links each product to its detail page with a back target', async () => {
    const row: AdminProductListItem = {
      id: 'p1',
      code: 'KP-1',
      name: 'Kopi Aren',
      categoryId: 'c1',
      categoryPath: 'Beverages',
      productType: 'MENU_FNB',
      skuCount: 2,
      priceRange: { min: 15000, max: 20000 },
      availability: { available: 2, total: 3 },
      isActive: true,
      isSellable: true,
      matched: null,
    }
    await renderWithRouter(
      <ProductTable sort={null} onSortChange={() => undefined} rows={[row]} loading={false} filtered={false} back="/acme/admin/catalog?page=2" />,
      { url: '/acme/admin/catalog', tenant: { id: 'T1', slug: 'acme', name: 'Acme' } },
    )
    const link = screen.getAllByRole('link').find((a) => a.getAttribute('href')?.includes('/catalog/'))
    expect(link?.getAttribute('href')).toContain('back=%2Facme%2Fadmin%2Fcatalog%3Fpage%3D2')
  })

  it('ProductForm previews variant SKU combinations and flags >100 SKU overflow', async () => {
    const user = userEvent.setup()
    const { container } = await wrap(
      <ProductForm
        tenantSlug="acme"
        categories={CATEGORIES}
        uoms={UOMS}
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )

    await user.click(screen.getByRole('switch', { name: /Product has variants/i }))
    await user.type(screen.getByPlaceholderText('Attribute name'), 'Size')
    await user.type(screen.getByPlaceholderText('Values (comma separated)'), 'S, M')

    expect(screen.getByText(/Generated SKU combinations \(2\/100\)/i)).toBeTruthy()

    const axeRes = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(axeRes.violations).toEqual([])
  })

  it('VariantsTab renders attributes and SKU table cleanly with 0 axe violations', async () => {
    const detail: AdminProductDetail = {
      product: {
        id: 'p1',
        categoryId: 'c1',
        code: 'KAOS',
        name: 'Kaos',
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
      attributes: [
        {
          attribute: { id: 'a1', productId: 'p1', name: 'Size', sortOrder: 0 },
          values: [
            { id: 'v1', attributeId: 'a1', value: 'S', sortOrder: 0 },
            { id: 'v2', attributeId: 'a1', value: 'M', sortOrder: 1 },
          ],
        },
      ],
      skus: [
        {
          id: 's1',
          productId: 'p1',
          skuCode: 'KAOS-S',
          variantLabel: 'S',
          isDefault: false,
          isActive: true,
          sortOrder: 0,
        },
      ],
      skuAttributeLinks: [{ skuId: 's1', attributeValueId: 'v1' }],
      skuUoms: [{ id: 'su1', skuId: 's1', uomId: 'u1', conversionFactor: '1', isBase: true }],
      barcodes: [],
      prices: [],
      availability: [],
      outlets: [],
      recipeItemCount: 0,
      modifierGroupLinkCount: 0,
    }

    const { container } = await wrap(
      <VariantsTab tenantSlug="acme" detail={detail} canEditMaster={true} />,
    )
    expect(screen.getByText('Size')).toBeTruthy()
    // DataTable renders the desktop table and the mobile cards; CSS shows one of them.
    expect(screen.getAllByDisplayValue('KAOS-S')).toHaveLength(2)

    const axeRes = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(axeRes.violations).toEqual([])
  })

  it('PriceMatrix drops a phone outlet choice once that outlet is hidden again', async () => {
    const user = userEvent.setup()
    const matrix: PriceMatrixResult = {
      outlets: [
        { id: 'o1', code: 'OUT01', name: 'Outlet Open', isActive: true },
        { id: 'o2', code: 'OUT02', name: 'Outlet Closed', isActive: false },
      ],
      canEditDefault: false,
      total: 1,
      page: 1,
      pageSize: 100,
      rows: [
        {
          productId: 'p1',
          productCode: 'KP-1',
          productName: 'Kopi',
          categoryPath: 'Beverages',
          isOpenPrice: false,
          skuId: 's1',
          skuCode: 'KP-1',
          variantLabel: null,
          uomId: 'u1',
          uomCode: 'pcs',
          uomName: 'Pieces',
          isBase: true,
          defaultPrice: null,
          outletPrices: { o1: null, o2: null },
        },
      ],
    }

    await wrap(<PriceMatrix tenantSlug="acme" data={matrix} />)
    const toggle = screen.getByRole('switch')
    const phoneSelect = screen.getByRole('combobox')

    await user.click(toggle)
    await user.click(phoneSelect)
    await user.click(screen.getByRole('option', { name: 'Outlet Closed' }))
    expect(phoneSelect.textContent).toContain('Outlet Closed')

    await user.click(toggle)
    expect(phoneSelect.textContent).toContain('Outlet Open')
  })

  it('PriceMatrix shows unset chip and sticky footer when cell changes', async () => {
    const user = userEvent.setup()
    const matrix: PriceMatrixResult = {
      outlets: [{ id: 'o1', code: 'OUT01', name: 'Outlet 1', isActive: true }],
      canEditDefault: true,
      total: 1,
      page: 1,
      pageSize: 100,
      rows: [
        {
          productId: 'p1',
          productCode: 'KP-1',
          productName: 'Kopi',
          categoryPath: 'Beverages',
          isOpenPrice: false,
          skuId: 's1',
          skuCode: 'KP-1',
          variantLabel: null,
          uomId: 'u1',
          uomCode: 'pcs',
          uomName: 'Pieces',
          isBase: true,
          defaultPrice: null,
          outletPrices: { o1: null },
        },
      ],
    }

    const { container } = await wrap(<PriceMatrix tenantSlug="acme" data={matrix} />)
    expect(screen.getAllByText('Not set').length).toBeGreaterThanOrEqual(1)

    const inputs = screen.getAllByLabelText(/Tenant Default KP-1 pcs/i)
    await user.click(inputs[0]!)
    await user.type(inputs[0]!, '15000')
    expect(screen.getByText(/1 unsaved change/i)).toBeTruthy()

    const axeRes = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(axeRes.violations).toEqual([])
  })

  it('AvailabilityMatrix displays icon+text status, locked outlet, and impact confirm dialog', async () => {
    const user = userEvent.setup()
    const data: AvailabilityMatrixResult = {
      outlets: [
        { id: 'o1', code: 'OUT01', name: 'Outlet 1', isActive: true },
        { id: 'o2', code: 'OUT02', name: 'Outlet 2', isActive: true },
      ],
      scopedOutletIds: ['o1'],
      total: 1,
      page: 1,
      pageSize: 50,
      rows: [
        {
          productId: 'p1',
          productCode: 'KP-1',
          productName: 'Kopi',
          categoryPath: 'Beverages',
          isActive: true,
          skus: [{ id: 's1', skuCode: 'KP-1', variantLabel: null, isActive: true }],
          productStatuses: { o1: 'AVAILABLE', o2: 'AVAILABLE' },
          skuOverrides: {},
          effectiveCounts: { o1: { available: 1, total: 1 }, o2: { available: 1, total: 1 } },
          matched: null,
        },
      ],
    }

    const { container } = await wrap(<AvailabilityMatrix tenantSlug="acme" data={data} />)
    expect(screen.getByLabelText('Outside your outlet scope')).toBeTruthy()
    const selectRowCheckbox = screen.getByRole('checkbox', { name: 'Kopi' })
    const selectRowLabel = container.querySelector(`label[for="${selectRowCheckbox.id}"]`)
    expect(selectRowLabel?.className).toContain('sr-only')

    await user.click(screen.getByRole('button', { name: 'Kopi Outlet 1' }))
    expect(screen.getByText(/Hide items in selected outlets/i)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: /Confirm unavailability/i }))
    expect(screen.getByText(/1 unsaved availability change/i)).toBeTruthy()

    const axeRes = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(axeRes.violations).toEqual([])
  })

  it('ProductForm hides the price, availability, modifier and recipe tabs from read-only users', async () => {
    const detail: AdminProductDetail = {
      product: {
        id: 'p2',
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
      },
      attributes: [],
      skus: [
        {
          id: 's2',
          productId: 'p2',
          skuCode: 'KOPI',
          variantLabel: null,
          isDefault: true,
          isActive: true,
          sortOrder: 0,
        },
      ],
      skuAttributeLinks: [],
      skuUoms: [{ id: 'su2', skuId: 's2', uomId: 'u1', conversionFactor: '1', isBase: true }],
      barcodes: [],
      prices: [],
      availability: [],
      outlets: [],
      recipeItemCount: 0,
      modifierGroupLinkCount: 0,
    }
    const alwaysVisible = ['Info', 'Variants & SKUs', 'UOMs & Barcodes']
    const editOnly = ['Prices', 'Outlet Availability', 'Modifiers', 'Recipe']

    const readOnly = await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={detail}
        categories={CATEGORIES}
        uoms={UOMS}
        canEditMaster={false}
        canManageTenantWide={false}
        scopedOutletIds={null}
      />,
    )
    for (const name of alwaysVisible) {
      expect(screen.getByRole('tab', { name })).toBeTruthy()
    }
    for (const name of [...editOnly, 'History']) {
      expect(screen.queryByRole('tab', { name })).toBeNull()
    }
    readOnly.unmount()

    await wrap(
      <ProductForm
        tenantSlug="acme"
        detail={detail}
        categories={CATEGORIES}
        uoms={UOMS}
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
        historyEnabled={true}
      />,
    )
    for (const name of [...alwaysVisible, ...editOnly, 'History']) {
      expect(screen.getByRole('tab', { name })).toBeTruthy()
    }
  })

  it('ProductTable offers the add action only to users who can create products', async () => {
    const readOnly = await wrap(<ProductTable sort={null} onSortChange={() => undefined} rows={[]} />)
    expect(screen.getByText('No products yet')).toBeTruthy()
    expect(screen.getByText('No products to show yet.')).toBeTruthy()
    expect(screen.queryByText(/Add your first product/)).toBeNull()
    expect(screen.queryByRole('link', { name: /Add product/i })).toBeNull()
    readOnly.unmount()

    await wrap(<ProductTable sort={null} onSortChange={() => undefined} rows={[]} canCreate />)
    expect(screen.getByText(/Add your first product/)).toBeTruthy()
    expect(screen.getByRole('link', { name: /Add product/i })).toBeTruthy()
  })

  it('ProductTable says "no match" instead of "no products yet" when a search or filter is active', async () => {
    await wrap(<ProductTable sort={null} onSortChange={() => undefined} rows={[]} filtered canCreate />)
    expect(screen.getByText('No products match your search')).toBeTruthy()
    expect(screen.getByText('Change the keyword or filters and try again.')).toBeTruthy()
    expect(screen.queryByText('No products yet')).toBeNull()
    expect(screen.queryByRole('link', { name: /Add product/i })).toBeNull()
  })

  it('ImportWizard renders steps, supports selecting and clearing a CSV file, and passes axe checks', async () => {
    const user = userEvent.setup()
    const { container } = await wrap(<ImportWizard tenantSlug="acme" canImportCatalog={true} />)
    expect(screen.getByText('Upload & Validate')).toBeTruthy()
    expect(screen.getByText('Choose a CSV file or drag and drop here')).toBeTruthy()
    const axeRes = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(axeRes.violations).toEqual([])

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['product_code,name\nKP-1,Kopi'], 'items.csv', { type: 'text/csv' })
    await user.upload(fileInput, file)

    expect(await screen.findByText('items.csv')).toBeTruthy()
    expect(screen.getByText('27 B')).toBeTruthy()
    expect(screen.getByText('Ready to validate (1 data row(s))')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Validate & preview' }) as HTMLButtonElement).disabled).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(screen.queryByText('items.csv')).toBeNull()
    expect((screen.getByRole('button', { name: 'Validate & preview' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('FeatureFlagsPanel shows empty state for empty registry and renders flags from injected test registry', async () => {
    const empty = await wrap(<FeatureFlagsPanel tenantSlug="acme" flags={[]} registry={{}} />)
    expect(screen.getByText('No configurable features yet')).toBeTruthy()
    expect(await axe.run(empty.container, { rules: { 'color-contrast': { enabled: false } } })).toMatchObject({
      violations: [],
    })
    cleanup()

    const testRegistry: Readonly<Record<string, FeatureFlagDefinition>> = {
      'ui.pos.fast_pay': {
        default: false,
        failMode: 'closed',
        description: 'Enable one-tap cash settle',
      },
    }
    const populated = await wrap(
      <FeatureFlagsPanel tenantSlug="acme" flags={[]} registry={testRegistry} />,
    )
    expect(screen.getByText('ui.pos.fast_pay')).toBeTruthy()
    expect(screen.getByText('Enable one-tap cash settle')).toBeTruthy()
    expect(
      await axe.run(populated.container, { rules: { 'color-contrast': { enabled: false } } }),
    ).toMatchObject({ violations: [] })
  })

  it('UomBarcodeTab renders multiple barcodes per unit with a single primary badge and Make primary action', async () => {
    const detail: AdminProductDetail = {
      product: {
        id: 'p1',
        categoryId: 'c1',
        code: 'KOPI',
        name: 'Kopi Susu',
        productType: 'RETAIL',
        hasVariants: false,
        baseUomId: 'u1',
        trackStock: true,
        taxable: true,
        taxCode: null,
        isActive: true,
        isOpenPrice: false,
        isSellable: true,
        sortOrder: 0,
      },
      skus: [{ id: 's1', productId: 'p1', skuCode: 'KOPI', variantLabel: null, isDefault: true, isActive: true, sortOrder: 0 }],
      skuUoms: [{ id: 'su1', skuId: 's1', uomId: 'u1', conversionFactor: '1', isBase: true }],
      barcodes: [
        { id: 'b1', skuUomId: 'su1', barcode: '8991001000002', isPrimary: true, sortOrder: 0 },
        { id: 'b2', skuUomId: 'su1', barcode: '8991001000019', isPrimary: false, sortOrder: 1 },
      ],
      attributes: [],
      skuAttributeLinks: [],
      prices: [],
      availability: [],
      outlets: [],
      recipeItemCount: 0,
      modifierGroupLinkCount: 0,
    }

    const { container } = await wrap(
      <UomBarcodeTab tenantSlug="acme" detail={detail} uoms={UOMS} canEditMaster={true} />,
    )

    expect(screen.getByText('8991001000002')).toBeTruthy()
    expect(screen.getByText('8991001000019')).toBeTruthy()
    expect(screen.getAllByText('Primary')).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Make primary' })).toHaveLength(1)

    const axeRes = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(axeRes.violations).toEqual([])
  })

  it('ProductForm highlights invalid required fields on submit instead of silently ignoring', async () => {
    const user = userEvent.setup()
    await wrap(
      <ProductForm
        tenantSlug="acme"
        categories={[]}
        uoms={[]}
        canEditMaster={true}
        canManageTenantWide={true}
        scopedOutletIds={null}
      />,
    )

    await user.click(screen.getByRole('button', { name: /Save product/i }))

    expect(screen.getByLabelText(/Product name/i)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText(/^Code$/i)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(/Product name is required/i)).toBeTruthy()
    expect(screen.getByText(/Code is required/i)).toBeTruthy()
    expect(screen.getByText(/Select Category first/i)).toBeTruthy()
    expect(screen.getByText(/Select Base UOM first/i)).toBeTruthy()
  })

  it('VariantsTab renders SKU code read-only for products without variants (BR-CAT-023)', async () => {
    const detail: AdminProductDetail = {
      product: {
        id: 'p1',
        categoryId: 'c1',
        code: 'KOPI',
        name: 'Kopi Hitam',
        productType: 'RETAIL',
        hasVariants: false,
        baseUomId: 'u1',
        trackStock: true,
        taxable: true,
        taxCode: null,
        isActive: true,
        isOpenPrice: false,
        isSellable: true,
        sortOrder: 0,
      },
      skus: [{ id: 's1', productId: 'p1', skuCode: 'KOPI', variantLabel: null, isDefault: true, isActive: true, sortOrder: 0 }],
      skuUoms: [{ id: 'su1', skuId: 's1', uomId: 'u1', conversionFactor: '1', isBase: true }],
      barcodes: [],
      attributes: [],
      skuAttributeLinks: [],
      prices: [],
      availability: [],
      outlets: [],
      recipeItemCount: 0,
      modifierGroupLinkCount: 0,
    }

    const { container } = await wrap(
      <VariantsTab tenantSlug="acme" detail={detail} canEditMaster={true} />,
    )

    expect(screen.queryByRole('textbox', { name: /SKU Code/i })).toBeNull()
    expect(screen.getAllByText('KOPI')).toHaveLength(2)
    expect(
      screen.getByText(/SKU code of a product without variants follows the product code/i),
    ).toBeTruthy()

    const axeRes = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(axeRes.violations).toEqual([])
  })

  it('VariantsTab offers ConvertToVariantsDialog only for non-variant products and passes axe', async () => {
    const user = userEvent.setup()
    const baseDetail: AdminProductDetail = {
      product: {
        id: 'p1',
        categoryId: 'c1',
        code: 'KOPI',
        name: 'Kopi Hitam',
        productType: 'RETAIL',
        hasVariants: false,
        baseUomId: 'u1',
        trackStock: true,
        taxable: true,
        taxCode: null,
        isActive: true,
        isOpenPrice: false,
        isSellable: true,
        sortOrder: 0,
      },
      skus: [{ id: 's1', productId: 'p1', skuCode: 'KOPI', variantLabel: null, isDefault: true, isActive: true, sortOrder: 0 }],
      skuUoms: [{ id: 'su1', skuId: 's1', uomId: 'u1', conversionFactor: '1', isBase: true }],
      barcodes: [],
      attributes: [],
      skuAttributeLinks: [],
      prices: [],
      availability: [],
      outlets: [],
      recipeItemCount: 0,
      modifierGroupLinkCount: 0,
    }

    const single = await wrap(<VariantsTab tenantSlug="acme" detail={baseDetail} canEditMaster={true} />)
    const convertBtn = screen.getByRole('button', { name: 'Add variants' })
    await user.click(convertBtn)
    expect(screen.getByText('Turn into a product with variants')).toBeTruthy()
    expect(
      await axe.run(single.container, { rules: { 'color-contrast': { enabled: false } } }),
    ).toMatchObject({ violations: [] })
    cleanup()

    await wrap(
      <VariantsTab
        tenantSlug="acme"
        detail={{ ...baseDetail, product: { ...baseDetail.product, hasVariants: true } }}
        canEditMaster={true}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Add variants' })).toBeNull()
  })

  it('VariantsTab offers ConvertToSingleDialog only for variant products with preview & passes axe', async () => {
    const user = userEvent.setup()
    previewConvertToSingleMock.mockResolvedValue({
      canConvert: true,
      blockReason: null,
      activeSkuCount: 1,
      remainingSku: { id: 's1', skuCode: 'KAOS-S', variantLabel: 'S' },
      newProductCode: 'KAOS-S',
      foldedOverrideCount: 1,
      stockWarnings: [{ skuCode: 'KAOS-M', outletCode: 'PST', qty: '5.0000' }],
    })
    const variantDetail: AdminProductDetail = {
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
      skus: [{ id: 's1', productId: 'p1', skuCode: 'KAOS-S', variantLabel: 'S', isDefault: false, isActive: true, sortOrder: 0 }],
      skuUoms: [{ id: 'su1', skuId: 's1', uomId: 'u1', conversionFactor: '1', isBase: true }],
      barcodes: [],
      attributes: [],
      skuAttributeLinks: [],
      prices: [],
      availability: [],
      outlets: [],
      recipeItemCount: 0,
      modifierGroupLinkCount: 0,
    }

    const withVariants = await wrap(
      <VariantsTab tenantSlug="acme" detail={variantDetail} canEditMaster={true} />,
    )
    const btn = screen.getByRole('button', { name: 'Remove variants' })
    await user.click(btn)
    expect(await screen.findByText(/The product code becomes KAOS-S/i)).toBeTruthy()
    expect(screen.getByText(/KAOS-M · PST · 5\.0000/)).toBeTruthy()
    expect(
      await axe.run(withVariants.container, { rules: { 'color-contrast': { enabled: false } } }),
    ).toMatchObject({ violations: [] })
    cleanup()

    await wrap(
      <VariantsTab
        tenantSlug="acme"
        detail={{ ...variantDetail, product: { ...variantDetail.product, hasVariants: false } }}
        canEditMaster={true}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Remove variants' })).toBeNull()
  })

  it('VariantsTab opens RenameAttributeValueDialog when clicking rename on an attribute value', async () => {
    const user = userEvent.setup()
    const detailWithAttrs: AdminProductDetail = {
      product: {
        id: 'p1',
        categoryId: 'c1',
        code: 'KAOS01',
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
      attributes: [
        {
          attribute: { id: 'a1', productId: 'p1', name: 'Color', sortOrder: 0 },
          values: [{ id: 'v1', attributeId: 'a1', value: 'Merah', sortOrder: 0 }],
        },
      ],
      skus: [
        { id: 's1', productId: 'p1', skuCode: 'KAOS01-MER', variantLabel: 'Merah', isDefault: false, isActive: true, sortOrder: 0 },
      ],
      skuAttributeLinks: [{ skuId: 's1', attributeValueId: 'v1' }],
      skuUoms: [{ id: 'su1', skuId: 's1', uomId: 'u1', conversionFactor: '1', isBase: true }],
      barcodes: [],
      prices: [],
      availability: [],
      outlets: [],
      recipeItemCount: 0,
      modifierGroupLinkCount: 0,
    }

    const { container } = await wrap(
      <VariantsTab tenantSlug="acme" detail={detailWithAttrs} canEditMaster={true} />,
    )
    const renameBtn = screen.getByRole('button', { name: 'Rename Merah' })
    await user.click(renameBtn)
    expect(screen.getByLabelText('New name')).toBeTruthy()
    expect(
      await axe.run(container, { rules: { 'color-contrast': { enabled: false } } }),
    ).toMatchObject({ violations: [] })
  })

  it('VariantsTab confirms before removing a value and flags an empty new value', async () => {
    const user = userEvent.setup()
    const detail = {
      product: { id: 'p1', code: 'KAOS', name: 'Kaos', hasVariants: true },
      attributes: [
        {
          attribute: { id: 'a1', productId: 'p1', name: 'Size', sortOrder: 0 },
          values: [
            { id: 'v1', attributeId: 'a1', value: 'S', sortOrder: 0 },
            { id: 'v2', attributeId: 'a1', value: 'M', sortOrder: 1 },
          ],
        },
      ],
      skus: [
        { id: 's1', skuCode: 'KAOS-S', variantLabel: 'S', isActive: true },
        { id: 's2', skuCode: 'KAOS-M', variantLabel: 'M', isActive: true },
      ],
      skuAttributeLinks: [
        { skuId: 's1', attributeValueId: 'v1' },
        { skuId: 's2', attributeValueId: 'v2' },
      ],
    } as unknown as AdminProductDetail

    await wrap(<VariantsTab tenantSlug="acme" detail={detail} canEditMaster={true} />)

    expect(screen.getByRole('button', { name: 'Remove variants' })).toHaveProperty('disabled', true)

    await user.click(screen.getByRole('button', { name: 'Add value' }))
    expect(screen.getByLabelText('Add value to Size').getAttribute('aria-invalid')).toBe('true')

    await user.click(screen.getByRole('button', { name: 'Delete M' }))
    expect(saveVariantsMock).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog').textContent).toContain('SKUs removed with it: 1')

    await user.click(screen.getByRole('button', { name: 'Delete value' }))
    expect(saveVariantsMock.mock.calls[0]?.[0]).toEqual({
      data: { action: 'removeValue', productId: 'p1', attributeValueId: 'v2' },
    })
  })

  it('CatalogExportDialog renders 4 kinds, fetches filtered export URL, and displays translated errors', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const origCreateObjectURL = URL.createObjectURL
    const origRevokeObjectURL = URL.revokeObjectURL
    URL.createObjectURL = vi.fn(() => 'blob:mock-csv')
    URL.revokeObjectURL = vi.fn()
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('sku_code\nKP-100', { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: 'VALIDATION_FAILED',
              messageKey: 'admin.catalog.export.tooManyRows',
            },
          }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        ),
      )

    try {
      await wrap(
        <CatalogExportDialog
          open={true}
          onOpenChange={onOpenChange}
          tenantSlug="acme"
          filter={{ q: 'kopi', type: 'RETAIL' }}
        />,
      )

      const radios = screen.getAllByRole('radio')
      expect(radios).toHaveLength(4)

      await user.click(screen.getByRole('radio', { name: 'Prices (prices.csv)' }))
      await user.click(screen.getByRole('button', { name: 'Download' }))

      expect(fetchSpy).toHaveBeenCalledWith(
        '/acme/admin/api/catalog-export?kind=price&q=kopi&type=RETAIL',
        { credentials: 'same-origin' },
      )
      expect(onOpenChange).toHaveBeenCalledWith(false)

      await user.click(screen.getByRole('button', { name: 'Download' }))
      expect(
        await screen.findByText(
          'The filtered result exceeds 50,000 rows. Narrow the product filter and try again.',
        ),
      ).toBeTruthy()
    } finally {
      URL.createObjectURL = origCreateObjectURL
      URL.revokeObjectURL = origRevokeObjectURL
      anchorClickSpy.mockRestore()
      fetchSpy.mockRestore()
    }
  })

  it('ImportWizard exposes UOM kind, toggles mode radio, and displays syncWarning + translated error file', async () => {
    const user = userEvent.setup()
    previewImportMock.mockReset()
    previewImportMock
      .mockResolvedValueOnce({
        ok: true,
        data: {
          valid: true,
          token: 'tok-1',
          warnings: [],
          errors: [],
          totalErrors: 0,
          summary: { product: { create: 1001, update: 0, unchanged: 0 } },
          syncWarning: { changeCount: 1001, activeDeviceCount: 3 },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          valid: false,
          warnings: [],
          errors: [
            {
              row: 2,
              column: 'sku_code',
              code: 'DUPLICATE_ROW',
              messageKey: 'import.error.duplicateRow',
            },
          ],
          totalErrors: 1,
          summary: { sku_uom: { create: 0, update: 0, unchanged: 0 } },
          errorFile: {
            headers: ['sku_code', 'uom'],
            rows: [
              {
                row: 2,
                cells: ['KP-100', 'pcs'],
                errors: [{ column: 'sku_code', messageKey: 'import.error.duplicateRow' }],
              },
            ],
          },
        },
      })

    await wrap(<ImportWizard tenantSlug="acme" canImportCatalog={true} canExport={false} />)

    const kindTrigger = screen.getByLabelText('Import type')
    await user.click(kindTrigger)
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Catalog (Products & SKUs)',
      'Units & barcodes',
      'Prices',
      'Outlet Availability',
    ])
    await user.click(screen.getByRole('option', { name: 'Units & barcodes' }))

    // UOM shows mode radios and template permission hint when !canExport
    expect(screen.getAllByRole('radio')).toHaveLength(2)
    expect(
      screen.getByText('The template for this file requires the export permission.'),
    ).toBeTruthy()

    await user.click(kindTrigger)
    await user.click(screen.getByRole('option', { name: 'Prices' }))
    expect(screen.queryAllByRole('radio')).toHaveLength(0)
    expect(screen.getByText('This file only updates existing items.')).toBeTruthy()

    // Large valid preview -> syncWarning banner rendered
    await user.click(kindTrigger)
    await user.click(screen.getByRole('option', { name: 'Catalog (Products & SKUs)' }))
    expect(screen.getAllByRole('radio')).toHaveLength(2)
    await user.type(screen.getByLabelText('Or paste CSV content'), 'product_code\nKP-1')
    await user.click(screen.getByRole('radio', { name: 'Add (new data)' }))
    await user.click(screen.getByRole('button', { name: 'Validate & preview' }))
    expect(
      await screen.findByText(
        'This import changes 1,001 records and will be synced to 3 active devices. Run it outside busy hours if possible.',
      ),
    ).toBeTruthy()

    // Invalid report -> Download error file + translated duplicateRow message
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(screen.getByRole('button', { name: 'Validate & preview' }))
    expect(await screen.findByRole('button', { name: 'Download error file' })).toBeTruthy()
    expect(screen.getByText('The same key appears on more than one row.')).toBeTruthy()
  })

  it('UomFactorDialog suggests proportional Rp100 price, preserves manual edits, and blocks invalid factor', async () => {
    const user = userEvent.setup()
    await wrap(
      <UomFactorDialog
        open={true}
        onOpenChange={vi.fn()}
        tenantSlug="acme"
        productId="p1"
        skuUom={{ id: 'su-dus', skuId: 's1', uomId: 'u-dus', conversionFactor: '24.0000' }}
        uomCode="dus"
        prices={[
          { id: 'pr-1', skuId: 's1', uomId: 'u-dus', outletId: null, price: 110000, currency: 'IDR' },
        ]}
        outlets={[]}
        canEditDefaultPrice={true}
      />,
    )

    const factorInput = screen.getByLabelText('New factor') as HTMLInputElement
    const saveBtn = screen.getByRole('button', { name: 'Save factor & prices' }) as HTMLButtonElement
    expect(saveBtn.disabled).toBe(true)

    await user.clear(factorInput)
    await user.type(factorInput, '12')
    const priceInput = screen.getByLabelText('Default price New price') as HTMLInputElement
    expect(priceInput.value).toBe('55.000')
    expect(saveBtn.disabled).toBe(false)

    // Manual edit preserved when factor changes again
    await user.clear(priceInput)
    await user.type(priceInput, '56000')
    await user.tab()
    expect(priceInput.value).toBe('56.000')

    await user.clear(factorInput)
    await user.type(factorInput, '10')
    expect(priceInput.value).toBe('56.000')

    // Invalid factor format disables save and displays validation error
    await user.clear(factorInput)
    await user.type(factorInput, '1,5')
    expect(saveBtn.disabled).toBe(true)
    expect(screen.getByText('Enter a number greater than 0, e.g. 12 or 1.5')).toBeTruthy()
  })

  it('UomFactorDialog parses comma decimal in id-ID and submits canonical dot-decimal factor', async () => {
    const user = userEvent.setup()
    saveSkuUomsMock.mockClear()
    await changeLocale('id-ID')
    await wrap(
      <UomFactorDialog
        open={true}
        onOpenChange={vi.fn()}
        tenantSlug="acme"
        productId="p1"
        skuUom={{ id: 'su-dus', skuId: 's1', uomId: 'u-dus', conversionFactor: '24.0000' }}
        uomCode="dus"
        prices={[]}
        outlets={[]}
        canEditDefaultPrice={true}
      />,
    )

    const factorInput = screen.getByLabelText('Faktor baru') as HTMLInputElement
    await user.clear(factorInput)
    await user.type(factorInput, '0,5')
    await user.click(screen.getByRole('button', { name: 'Simpan faktor & harga' }))

    await vi.waitFor(() =>
      expect(saveSkuUomsMock).toHaveBeenCalledWith(
        {
          data: expect.objectContaining({ conversionFactor: '0.5' }),
        },
        expect.anything(),
      ),
    )
    await changeLocale('en-US')
  })
})
