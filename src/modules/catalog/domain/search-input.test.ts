import { describe, expect, it } from 'vitest'
import {
  CATALOG_SEARCH_MAX_LENGTH,
  cleanSearchText,
  escapeLikeText,
  parseCatalogSearch,
} from './search-input'

describe('cleanSearchText', () => {
  it('trims and strips control characters a scanner appends', () => {
    expect(cleanSearchText('  8991001000002\t')).toBe('8991001000002')
    expect(cleanSearchText('8991001000002\r\n')).toBe('8991001000002')
  })

  it('keeps inner spaces and non-ASCII letters', () => {
    expect(cleanSearchText('Kopi  Susu Café')).toBe('Kopi  Susu Café')
  })

  it('cuts to the maximum length and never leaves trailing spaces', () => {
    const long = `${'a'.repeat(CATALOG_SEARCH_MAX_LENGTH - 1)} b`
    expect(cleanSearchText(long)).toBe('a'.repeat(CATALOG_SEARCH_MAX_LENGTH - 1))
    expect(cleanSearchText('x'.repeat(200))).toHaveLength(CATALOG_SEARCH_MAX_LENGTH)
  })
})

describe('escapeLikeText', () => {
  it('escapes %, _ and the backslash', () => {
    expect(escapeLikeText('50%_off\\x')).toBe('50\\%\\_off\\\\x')
  })
})

describe('parseCatalogSearch', () => {
  it('returns null for empty or control-only input', () => {
    expect(parseCatalogSearch(undefined)).toBeNull()
    expect(parseCatalogSearch(null)).toBeNull()
    expect(parseCatalogSearch('   ')).toBeNull()
    expect(parseCatalogSearch('\t\r\n')).toBeNull()
  })

  it('builds the pattern and the barcode key', () => {
    expect(parseCatalogSearch('Kaos-M')).toEqual({
      text: 'Kaos-M',
      likePattern: '%Kaos-M%',
      barcodeKey: 'kaos-m',
    })
  })

  it('maps UPC-A and EAN-13 spellings to the same barcode key', () => {
    expect(parseCatalogSearch('036000291452')?.barcodeKey).toBe('00036000291452')
    expect(parseCatalogSearch('0036000291452')?.barcodeKey).toBe('00036000291452')
  })

  it('treats % and _ as literal characters in the pattern', () => {
    expect(parseCatalogSearch('50%_x')?.likePattern).toBe('%50\\%\\_x%')
  })

  it('has no barcode key when the text is longer than a barcode can be', () => {
    const term = parseCatalogSearch('a'.repeat(70))
    expect(term?.barcodeKey).toBeNull()
    expect(term?.likePattern).toBe(`%${'a'.repeat(70)}%`)
  })
})
