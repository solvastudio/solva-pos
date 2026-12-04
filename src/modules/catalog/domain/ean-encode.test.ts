import { describe, expect, it } from 'vitest'
import { encodeEanPattern } from './ean-encode'

describe('encodeEanPattern (BR-CAT-033)', () => {
  it('encodes EAN-13 to the reference 95-module pattern', () => {
    const p = encodeEanPattern('5901234123457')
    expect(p?.symbology).toBe('EAN13')
    expect(p?.modules).toBe(
      '10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101',
    )
  })

  it('encodes EAN-8 to the reference 67-module pattern', () => {
    const p = encodeEanPattern('96385074')
    expect(p?.symbology).toBe('EAN8')
    expect(p?.modules).toBe(
      '1010001011010111101111010110111010101001110111001010001001011100101',
    )
  })

  it('encodes UPC-A as EAN-13 with a leading zero', () => {
    const upc = encodeEanPattern('036000291452')
    const ean = encodeEanPattern('0036000291452')
    expect(upc?.symbology).toBe('UPCA')
    expect(upc?.modules).toBe(ean?.modules)
    expect(upc?.modules).toHaveLength(95)
  })

  it('returns null for wrong check digits and non-EAN text', () => {
    expect(encodeEanPattern('5901234123458')).toBeNull()
    expect(encodeEanPattern('ABC-123')).toBeNull()
    expect(encodeEanPattern('12345')).toBeNull()
    expect(encodeEanPattern('00012345678905')).toBeNull()
  })

  it('encodes internal barcodes (prefix 20)', () => {
    expect(encodeEanPattern('2000000000015')?.modules).toHaveLength(95)
  })
})
