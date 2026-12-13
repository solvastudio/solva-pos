import { describe, expect, it } from 'vitest'
import { toCategoryTaxMap } from '~/modules/catalog/shared'
import { createBillTaxLookup, findUnresolvedBillItems, lineTaxForBillItem } from './bill-tax'

describe('pos/domain/bill-tax', () => {
  it('keeps stored taxable flag under single-tax profiles and ignores lookup', () => {
    const lookup = () => 'PB1' as const
    expect(lineTaxForBillItem('PPN', { taxable: true, product_id: 'p1' }, lookup)).toEqual({ taxable: true })
    expect(lineTaxForBillItem('PPN', { taxable: false, product_id: 'p1' }, lookup)).toEqual({ taxable: false })
  })

  it('resolves PB1, PPN, EXEMPT, UNRESOLVED, and missing lookup under PPN_PB1', () => {
    const map = new Map<string, 'PB1' | 'PPN' | 'EXEMPT' | 'UNRESOLVED'>([
      ['p-pb1', 'PB1'],
      ['p-ppn', 'PPN'],
      ['p-ex', 'EXEMPT'],
      ['p-un', 'UNRESOLVED'],
    ])
    const lookup = (id: string | null | undefined) => (id ? (map.get(id) ?? 'UNRESOLVED') : 'UNRESOLVED')

    expect(lineTaxForBillItem('PPN_PB1', { taxable: true, product_id: 'p-pb1' }, lookup)).toEqual({
      taxable: true,
      taxCode: 'PB1',
    })
    expect(lineTaxForBillItem('PPN_PB1', { taxable: true, product_id: 'p-ppn' }, lookup)).toEqual({
      taxable: true,
      taxCode: 'PPN',
    })
    expect(lineTaxForBillItem('PPN_PB1', { taxable: true, product_id: 'p-ex' }, lookup)).toEqual({ taxable: false })
    expect(lineTaxForBillItem('PPN_PB1', { taxable: true, product_id: 'p-un' }, lookup)).toEqual({ taxable: false })
    expect(lineTaxForBillItem('PPN_PB1', { taxable: true, product_id: 'p-pb1' }, undefined)).toEqual({
      taxable: false,
    })
  })

  it('findUnresolvedBillItems returns empty for PPN and flags UNRESOLVED or missing lookup for PPN_PB1', () => {
    const items = [{ product_id: 'p1' }, { product_id: 'p2' }]
    const lookup = (id: string | null | undefined) => (id === 'p1' ? 'PB1' : 'UNRESOLVED')

    expect(findUnresolvedBillItems('PPN', items, lookup)).toEqual([])
    expect(findUnresolvedBillItems('PPN_PB1', items, lookup)).toEqual([{ product_id: 'p2' }])
    expect(findUnresolvedBillItems('PPN_PB1', items, undefined)).toEqual(items)
  })

  it('createBillTaxLookup resolves exempt, product override, category inheritance, and unknown ids', () => {
    const cats = toCategoryTaxMap([
      { id: 'c-root', parentId: null, taxCode: 'PB1' },
      { id: 'c-child', parentId: 'c-root', taxCode: null },
    ])
    const lookup = createBillTaxLookup(
      [
        { id: 'p-exempt', taxable: false, tax_code: null, category_id: 'c-root' },
        { id: 'p-override', taxable: true, tax_code: 'PPN', category_id: 'c-root' },
        { id: 'p-inherit', taxable: true, tax_code: null, category_id: 'c-child' },
      ],
      cats,
    )

    expect(lookup('p-exempt')).toBe('EXEMPT')
    expect(lookup('p-override')).toBe('PPN')
    expect(lookup('p-inherit')).toBe('PB1')
    expect(lookup('unknown')).toBe('UNRESOLVED')
    expect(lookup(null)).toBe('UNRESOLVED')
  })
})
