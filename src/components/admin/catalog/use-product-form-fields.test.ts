import { describe, expect, it } from 'vitest'
import {
  isProductFormDirty,
  parseDraftAttributes,
  type ProductFormValues,
} from './use-product-form-fields'

describe('parseDraftAttributes', () => {
  it('trims names and values and drops empty values', () => {
    expect(parseDraftAttributes([{ id: 'a1', name: ' Size ', valuesRaw: 'S, M ,,L ' }])).toEqual([
      { id: 'a1', name: 'Size', values: ['S', 'M', 'L'] },
    ])
  })

  it('drops attributes without a name or without any value', () => {
    expect(
      parseDraftAttributes([
        { id: 'a1', name: '   ', valuesRaw: 'Red' },
        { id: 'a2', name: 'Color', valuesRaw: ' , ' },
        { id: 'a3', name: 'Fit', valuesRaw: 'Slim' },
      ]),
    ).toEqual([{ id: 'a3', name: 'Fit', values: ['Slim'] }])
  })
})

const STORED = {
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
} as const

const STORED_VALUES: ProductFormValues = {
  name: 'Kopi Susu',
  code: 'KOPI',
  categoryId: 'c1',
  productType: 'RETAIL',
  baseUomId: 'u1',
  barcode: '',
  trackStock: true,
  taxable: true,
  taxCode: '',
  isOpenPrice: false,
  isSellable: true,
  isActive: true,
  hasVariants: false,
  draftAttrs: [{ id: 'attr-1', name: '', valuesRaw: '' }],
}

const EMPTY_VALUES: ProductFormValues = {
  ...STORED_VALUES,
  name: '',
  code: '',
  categoryId: '',
  baseUomId: '',
}

describe('isProductFormDirty', () => {
  it('is clean when a stored product is unchanged, ignoring surrounding spaces', () => {
    expect(isProductFormDirty(STORED, STORED_VALUES, false)).toBe(false)
    expect(isProductFormDirty(STORED, { ...STORED_VALUES, name: ' Kopi Susu ' }, false)).toBe(false)
  })

  it('is dirty when a stored product field changes', () => {
    expect(isProductFormDirty(STORED, { ...STORED_VALUES, name: 'Kopi' }, false)).toBe(true)
    expect(isProductFormDirty(STORED, { ...STORED_VALUES, taxable: false }, false)).toBe(true)
    expect(isProductFormDirty(STORED, { ...STORED_VALUES, taxCode: 'PB1' }, false)).toBe(true)
    expect(isProductFormDirty(STORED, { ...STORED_VALUES, productType: 'MENU_FNB' }, false)).toBe(true)
  })

  it('is clean for an untouched new product', () => {
    expect(isProductFormDirty(null, EMPTY_VALUES, false)).toBe(false)
  })

  it('ignores a generated code until the user types one', () => {
    expect(isProductFormDirty(null, { ...EMPTY_VALUES, code: 'KOPI-0001' }, false)).toBe(false)
    expect(isProductFormDirty(null, { ...EMPTY_VALUES, code: 'KOPI-0001' }, true)).toBe(true)
  })

  it('is dirty for a new product once something is filled in', () => {
    expect(isProductFormDirty(null, { ...EMPTY_VALUES, name: 'Teh' }, false)).toBe(true)
    expect(isProductFormDirty(null, { ...EMPTY_VALUES, hasVariants: true }, false)).toBe(true)
    expect(
      isProductFormDirty(
        null,
        { ...EMPTY_VALUES, draftAttrs: [{ id: 'attr-1', name: 'Ukuran', valuesRaw: '' }] },
        false,
      ),
    ).toBe(true)
  })
})
