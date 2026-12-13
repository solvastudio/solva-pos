import { describe, expect, it } from 'vitest'
import { resolveCategoryTax, resolveEffectiveTax, toCategoryTaxMap, type TaxCategoryNode } from './effective-tax'

describe('modules/catalog/domain/effective-tax', () => {
  const categories: TaxCategoryNode[] = [
    { id: 'root-pb1', parentId: null, taxCode: 'PB1' },
    { id: 'child-inherit', parentId: 'root-pb1', taxCode: null },
    { id: 'child-exempt', parentId: 'root-pb1', taxCode: 'EXEMPT' },
    { id: 'root-unset', parentId: null, taxCode: null },
    { id: 'cycle-a', parentId: 'cycle-b', taxCode: null },
    { id: 'cycle-b', parentId: 'cycle-a', taxCode: null },
  ]
  const byId = toCategoryTaxMap(categories)

  it('returns EXEMPT when product is non-taxable regardless of taxCode', () => {
    expect(resolveEffectiveTax({ taxable: false, taxCode: 'PB1', categoryId: 'root-pb1' }, byId)).toBe('EXEMPT')
  })

  it('prefers product taxCode override over category tax', () => {
    expect(resolveEffectiveTax({ taxable: true, taxCode: 'PPN', categoryId: 'root-pb1' }, byId)).toBe('PPN')
  })

  it('inherits category tax from parent when child category has null taxCode', () => {
    expect(resolveEffectiveTax({ taxable: true, taxCode: null, categoryId: 'child-inherit' }, byId)).toBe('PB1')
  })

  it('lets child category EXEMPT override parent PB1', () => {
    expect(resolveEffectiveTax({ taxable: true, taxCode: null, categoryId: 'child-exempt' }, byId)).toBe('EXEMPT')
  })

  it('returns UNRESOLVED for unset root, missing category, or cycle without looping', () => {
    expect(resolveCategoryTax('root-unset', byId)).toBe('UNRESOLVED')
    expect(resolveCategoryTax('missing', byId)).toBe('UNRESOLVED')
    expect(resolveCategoryTax('cycle-a', byId)).toBe('UNRESOLVED')
  })
})
