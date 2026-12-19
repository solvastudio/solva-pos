import { describe, expect, it } from 'vitest'
import { barcodeKey } from './barcode'
import {
  SKU_PICKER_MAX_TOKENS,
  parseSkuPickerSearch,
} from './sku-picker-search'

describe('parseSkuPickerSearch', () => {
  it('returns an empty search for null, undefined, blanks and control characters only', () => {
    for (const raw of [null, undefined, '', '   ', '\t\r\n']) {
      const s = parseSkuPickerSearch(raw)
      expect(s.text).toBe('')
      expect(s.tokenPatterns).toEqual([])
      expect(s.barcodeKey).toBeNull()
      expect(s.exactCode).toBe('')
    }
  })

  it('splits the text into one pattern per word', () => {
    const s = parseSkuPickerSearch('  kaos   merah L ')
    expect(s.text).toBe('kaos   merah L')
    expect(s.tokenPatterns).toEqual(['%kaos%', '%merah%', '%L%'])
  })

  it('keeps at most SKU_PICKER_MAX_TOKENS words', () => {
    const s = parseSkuPickerSearch('a b c d e f g h')
    expect(s.tokenPatterns).toHaveLength(SKU_PICKER_MAX_TOKENS)
    expect(s.tokenPatterns[SKU_PICKER_MAX_TOKENS - 1]).toBe('%f%')
  })

  it('escapes backslash, percent and underscore in every word', () => {
    const s = parseSkuPickerSearch('50% a_b c\\d')
    expect(s.tokenPatterns).toEqual(['%50\\%%', '%a\\_b%', '%c\\\\d%'])
  })

  it('computes the barcode key of the whole text, case insensitively', () => {
    expect(parseSkuPickerSearch('KAOS-M-001').barcodeKey).toBe('kaos-m-001')
    expect(parseSkuPickerSearch('8991001000002').barcodeKey).toBe(barcodeKey('8991001000002'))
  })

  it('has no barcode key when the text is longer than a barcode can be', () => {
    expect(parseSkuPickerSearch('a'.repeat(70)).barcodeKey).toBeNull()
  })

  it('lower-cases the exact code and strips scanner control characters', () => {
    const s = parseSkuPickerSearch('KAOS-M\r\n')
    expect(s.text).toBe('KAOS-M')
    expect(s.exactCode).toBe('kaos-m')
  })
})
