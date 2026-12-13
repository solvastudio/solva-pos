import { describe, expect, it } from 'vitest'
import { resolveItemTax } from './item-tax'

describe('pos/domain/item-tax', () => {
  it('ignores effectiveTax under single-tax profiles', () => {
    expect(resolveItemTax('PPN', { taxable: true, effectiveTax: 'PB1' })).toEqual({
      ok: true,
      taxable: true,
      taxCode: null,
    })
  })

  it('resolves PB1, PPN, EXEMPT, and rejects UNRESOLVED under PPN_PB1', () => {
    expect(resolveItemTax('PPN_PB1', { taxable: true, effectiveTax: 'PB1' })).toEqual({
      ok: true,
      taxable: true,
      taxCode: 'PB1',
    })
    expect(resolveItemTax('PPN_PB1', { taxable: true, effectiveTax: 'PPN' })).toEqual({
      ok: true,
      taxable: true,
      taxCode: 'PPN',
    })
    expect(resolveItemTax('PPN_PB1', { taxable: true, effectiveTax: 'EXEMPT' })).toEqual({
      ok: true,
      taxable: false,
      taxCode: null,
    })
    expect(resolveItemTax('PPN_PB1', { taxable: true, effectiveTax: 'UNRESOLVED' })).toEqual({
      ok: false,
      error: 'TAX_UNRESOLVED',
    })
    expect(resolveItemTax('PPN_PB1', { taxable: true })).toEqual({
      ok: false,
      error: 'TAX_UNRESOLVED',
    })
    expect(resolveItemTax('PPN_PB1', { taxable: false })).toEqual({
      ok: true,
      taxable: false,
      taxCode: null,
    })
  })
})
