import { describe, expect, it } from 'vitest'
import {
  CATEGORY_AUDIT_SPEC,
  PRODUCT_AUDIT_SPEC,
  SKU_AUDIT_SPEC,
  SKU_UOM_AUDIT_SPEC,
  UOM_AUDIT_SPEC,
} from './audit-specs'

describe('catalog/server audit-specs', () => {
  it('whitelists every snapshot key, builds non-empty labels, and sets product root on SKU specs', () => {
    const prod = PRODUCT_AUDIT_SPEC.snapshot({
      id: 'p1',
      code: 'KP-1',
      name: 'Kopi',
      productType: 'RETAIL',
      hasVariants: false,
      categoryName: 'Minuman',
      baseUomCode: 'pcs',
      trackStock: true,
      taxable: false,
      taxCode: null,
      isActive: true,
      isSellable: true,
      isOpenPrice: false,
      skuCount: 1,
    })
    for (const key of Object.keys(prod)) expect(PRODUCT_AUDIT_SPEC.fields).toContain(key)
    expect(
      PRODUCT_AUDIT_SPEC.label({
        id: 'p1',
        code: 'KP-1',
        name: 'Kopi',
        productType: 'RETAIL',
        hasVariants: false,
        categoryName: null,
        baseUomCode: null,
        trackStock: true,
        taxable: false,
        taxCode: null,
        isActive: true,
        isSellable: true,
        isOpenPrice: false,
      }).length,
    ).toBeGreaterThan(0)

    const skuRow = {
      id: 's1',
      productId: 'p1',
      productName: 'Kopi',
      skuCode: 'KP-1-M',
      variantLabel: 'M',
      isDefault: false,
      isActive: true,
    }
    for (const key of Object.keys(SKU_AUDIT_SPEC.snapshot(skuRow))) {
      expect(SKU_AUDIT_SPEC.fields).toContain(key)
    }
    expect(SKU_AUDIT_SPEC.label(skuRow)).toBe('Kopi — M')
    expect(SKU_AUDIT_SPEC.root?.(skuRow)).toEqual({ type: 'product', id: 'p1' })

    const skuUomRow = {
      id: 'su1',
      productId: 'p1',
      productName: 'Kopi',
      variantLabel: null,
      uomCode: 'box',
      conversionFactor: '12',
      isBase: false,
      barcode: '123',
    }
    for (const key of Object.keys(SKU_UOM_AUDIT_SPEC.snapshot(skuUomRow))) {
      expect(SKU_UOM_AUDIT_SPEC.fields).toContain(key)
    }
    expect(SKU_UOM_AUDIT_SPEC.label(skuUomRow)).toBe('Kopi · box')
    expect(SKU_UOM_AUDIT_SPEC.root?.(skuUomRow)).toEqual({ type: 'product', id: 'p1' })

    const uomRow = {
      id: 'u1',
      code: 'pcs',
      name: 'Pieces',
      allowFraction: false,
      version: 1,
      deletedAt: null,
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z',
    }
    for (const key of Object.keys(UOM_AUDIT_SPEC.snapshot(uomRow))) {
      expect(UOM_AUDIT_SPEC.fields).toContain(key)
    }
    expect(UOM_AUDIT_SPEC.label(uomRow)).toBe('Pieces (pcs)')

    const catRow = { id: 'c1', name: 'Minuman', parentName: null, taxCode: null }
    for (const key of Object.keys(CATEGORY_AUDIT_SPEC.snapshot(catRow))) {
      expect(CATEGORY_AUDIT_SPEC.fields).toContain(key)
    }
    expect(CATEGORY_AUDIT_SPEC.label(catRow)).toBe('Minuman')
  })
})
