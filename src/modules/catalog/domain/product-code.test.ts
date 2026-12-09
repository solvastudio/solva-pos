import { describe, expect, it } from 'vitest'
import {
  deriveProductCodePrefix,
  deriveVariantSkuCode,
  formatProductCode,
  parseAutoProductCode,
  variantLabelSegments,
} from './product-code'

describe('deriveProductCodePrefix (BR-CAT-049)', () => {
  it.each([
    ['Kopi Susu', 'KOPI'],
    ['Nasi Goreng', 'NASI'],
    ['Es Teh Manis', 'ESTE'],
    ['Es', 'ES'],
    ['Teh', 'TEH'],
    ['Di Rumah', 'DIRU'],
    ['7Up', '7UP'],
    ['3 in 1 Coffee', '3IN1'],
    ['  kopi  ', 'KOPI'],
    ['Cafe', 'CAFE'],
    ['Café', 'CAFE'],
    ['Bakso Urat Super', 'BAKS'],
  ])('%s -> %s', (name, expected) => {
    expect(deriveProductCodePrefix(name)).toBe(expected)
  })

  it.each([[''], ['   '], ['+++'], ['コーヒー']])('falls back to ITEM for %j', (name) => {
    expect(deriveProductCodePrefix(name)).toBe('ITEM')
  })
})

describe('formatProductCode', () => {
  it('pads to four digits and widens above 9999', () => {
    expect(formatProductCode('KOPI', 1)).toBe('KOPI-0001')
    expect(formatProductCode('KOPI', 9999)).toBe('KOPI-9999')
    expect(formatProductCode('KOPI', 12345)).toBe('KOPI-12345')
  })
})

describe('parseAutoProductCode', () => {
  it('parses generator-shaped codes', () => {
    expect(parseAutoProductCode('KOPI-0001')).toEqual({ prefix: 'KOPI', n: 1 })
    expect(parseAutoProductCode('7UP-0012')).toEqual({ prefix: '7UP', n: 12 })
    expect(parseAutoProductCode('ITEM-12345')).toEqual({ prefix: 'ITEM', n: 12345 })
  })

  it.each([['KOPI-0000'], ['kopi-0001'], ['KOPI-001'], ['KOPITEH-0001'], ['KOPI-0001A'], ['KOPI0001'], ['']])(
    'rejects %j',
    (code) => {
      expect(parseAutoProductCode(code)).toBeNull()
    },
  )
})

describe('variantLabelSegments and deriveVariantSkuCode (BR-CAT-051 item 3)', () => {
  it('derives one segment per label part', () => {
    expect(variantLabelSegments('S / Merah')).toEqual(['S', 'MER'])
    expect(variantLabelSegments('Merah')).toEqual(['MER'])
    expect(variantLabelSegments('')).toEqual(['V'])
    expect(variantLabelSegments(' / ')).toEqual(['V'])
  })

  it('builds the SKU code from the parent code and the label', () => {
    expect(deriveVariantSkuCode('KAOS-0001', 'S / Merah')).toBe('KAOS-0001-S-MER')
    expect(deriveVariantSkuCode('KAOS-0001', 'Merah')).toBe('KAOS-0001-MER')
  })

  it('never exceeds the 40 character SKU code limit', () => {
    const parent = 'A'.repeat(30)
    expect(deriveVariantSkuCode(parent, 'Merah / Besar / Panjang').length).toBeLessThanOrEqual(40)
  })
})
