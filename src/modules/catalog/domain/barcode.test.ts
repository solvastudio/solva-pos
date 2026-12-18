import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  barcodeKey,
  barcodeWarnings,
  buildInternalEan13,
  gtinCheckDigit,
  hasValidGtinCheckDigit,
  isGtinCandidate,
  isScaleReservedPrefix,
  legacyBarcodeKey,
} from './barcode'

describe('barcodeKey (BR-CAT-026)', () => {
  it.each([
    ['036000291452', '00036000291452'],
    ['0036000291452', '00036000291452'],
    [' 96385074 ', '00000096385074'],
    ['4006381333931', '04006381333931'],
    ['10614141000415', '10614141000415'],
    ['12345', '12345'],
    ['ABC-123', 'abc-123'],
    ['123456789012345', '123456789012345'],
    ['  KODE 01  ', 'kode 01'],
    ['ab-1', 'ab-1'],
    ['Kode-2', 'kode-2'],
    ['É-1', 'É-1'],
  ])('%s -> %s', (raw, key) => {
    expect(barcodeKey(raw)).toBe(key)
  })

  it('treats UPC-A and the same EAN-13 with a leading zero as one key', () => {
    expect(barcodeKey('036000291452')).toBe(barcodeKey('0036000291452'))
  })

  it('treats codes that differ only by ASCII letter case as one key', () => {
    expect(barcodeKey('AB-1')).toBe(barcodeKey('ab-1'))
    expect(barcodeKey(' Ab-1 ')).toBe('ab-1')
  })

  it('is idempotent', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 64 }), (raw) => {
        expect(barcodeKey(barcodeKey(raw))).toBe(barcodeKey(raw))
      }),
    )
  })

  it('never changes digit-only keys other than by padding', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[0-9]{1,20}$/), (raw) => {
        expect(barcodeKey(raw)).toBe(isGtinCandidate(raw) ? raw.padStart(14, '0') : raw)
      }),
    )
  })
})

describe('isGtinCandidate', () => {
  it('accepts only digit strings of length 8, 12, 13, 14', () => {
    expect(isGtinCandidate('96385074')).toBe(true)
    expect(isGtinCandidate('036000291452')).toBe(true)
    expect(isGtinCandidate('4006381333931')).toBe(true)
    expect(isGtinCandidate('10614141000415')).toBe(true)
    expect(isGtinCandidate('1234567')).toBe(false)
    expect(isGtinCandidate('12345678901')).toBe(false)
    expect(isGtinCandidate('40063813339A1')).toBe(false)
  })
})

describe('gtinCheckDigit / hasValidGtinCheckDigit', () => {
  it.each([
    ['400638133393', 1],
    ['03600029145', 2],
    ['9638507', 4],
    ['899100100000', 2],
    ['200000000001', 5],
  ])('body %s -> %i', (body, digit) => {
    expect(gtinCheckDigit(body)).toBe(digit)
  })

  it('validates full codes and returns null for non-GTIN codes', () => {
    expect(hasValidGtinCheckDigit('4006381333931')).toBe(true)
    expect(hasValidGtinCheckDigit('036000291452')).toBe(true)
    expect(hasValidGtinCheckDigit('96385074')).toBe(true)
    expect(hasValidGtinCheckDigit('8991001000002')).toBe(true)
    expect(hasValidGtinCheckDigit('8991001000003')).toBe(false)
    expect(hasValidGtinCheckDigit('ABC')).toBeNull()
    expect(hasValidGtinCheckDigit('12345')).toBeNull()
  })

  it('rejects non-digit bodies', () => {
    expect(() => gtinCheckDigit('12A')).toThrow()
  })
})

describe('isScaleReservedPrefix', () => {
  it('flags 13-digit codes starting with 21..29 only', () => {
    expect(isScaleReservedPrefix('2100000000012')).toBe(true)
    expect(isScaleReservedPrefix('2900000000001')).toBe(true)
    expect(isScaleReservedPrefix('2000000000015')).toBe(false)
    expect(isScaleReservedPrefix('3000000000000')).toBe(false)
    expect(isScaleReservedPrefix('210000000001')).toBe(false)
  })
})

describe('buildInternalEan13 (BR-CAT-027)', () => {
  it.each([
    [1, '2000000000015'],
    [2, '2000000000022'],
    [3, '2000000000039'],
    [42, '2000000000428'],
    [9_999_999_999, '2099999999998'],
  ])('sequence %i -> %s', (seq, code) => {
    expect(buildInternalEan13(seq)).toBe(code)
    expect(hasValidGtinCheckDigit(code)).toBe(true)
    expect(isScaleReservedPrefix(code)).toBe(false)
  })

  it('rejects out-of-range or fractional sequences', () => {
    expect(() => buildInternalEan13(0)).toThrow()
    expect(() => buildInternalEan13(10_000_000_000)).toThrow()
    expect(() => buildInternalEan13(1.5)).toThrow()
  })
})

describe('barcodeWarnings', () => {
  it('returns non-blocking warnings', () => {
    expect(barcodeWarnings('8991001000002')).toEqual([])
    expect(barcodeWarnings('8991001000003')).toEqual(['CHECK_DIGIT_INVALID'])
    expect(barcodeWarnings('2100000000012')).toEqual(['SCALE_PREFIX_RESERVED'])
    expect(barcodeWarnings('2100000000013')).toEqual(['CHECK_DIGIT_INVALID', 'SCALE_PREFIX_RESERVED'])
    expect(barcodeWarnings('KODE-INTERNAL')).toEqual([])
  })
})

describe('legacyBarcodeKey', () => {
  it('matches the old behaviour: GTIN padding without case folding', () => {
    expect(legacyBarcodeKey('036000291452')).toBe('00036000291452')
    expect(legacyBarcodeKey('ABC-123')).toBe('ABC-123')
    expect(legacyBarcodeKey('  KODE 01  ')).toBe('KODE 01')
  })

  it('differs from barcodeKey only by letter case', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 64 }), (raw) => {
        expect(barcodeKey(raw)).toBe(legacyBarcodeKey(raw).replace(/[A-Z]/g, (c) => c.toLowerCase()))
      }),
    )
  })
})
