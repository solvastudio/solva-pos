/**
 * Search text handling for the SKU picker dialog (BR-CAT-058).
 * Pure and deterministic; the server turns the result into SQL.
 *
 * Differs from the catalog list search (BR-CAT-056): the text is split into words and every word
 * must match, so "merah kaos" finds the SKU of variant "L / Merah" of product "Kaos Polos".
 */
import { BARCODE_MAX_LENGTH, barcodeKey } from './barcode'
import { cleanSearchText, escapeLikeText } from './search-input'

/** Rows per page; the server fetches one extra row to learn whether another page exists. */
export const SKU_PICKER_PAGE_SIZE = 50

/** Words beyond this count in the search text are ignored. */
export const SKU_PICKER_MAX_TOKENS = 6

/** Largest page offset accepted from a client (50 rows x 200 pages). */
export const SKU_PICKER_MAX_OFFSET = 10_000

/** Most SKU ids one by-ids request may carry. */
export const SKU_PICKER_BY_IDS_MAX = 1000

export type SkuPickerKind = 'INGREDIENT' | 'STOCK' | 'MENU'

export interface SkuPickerSearch {
  /** Cleaned search text; empty string when there is nothing to search for. */
  text: string
  /** One `ILIKE` pattern (`%word%`, with `\`, `%` and `_` escaped) per word, at most SKU_PICKER_MAX_TOKENS. */
  tokenPatterns: string[]
  /** Exact-match barcode key of the whole text, or null when the text cannot be a barcode. */
  barcodeKey: string | null
  /** Lower-cased whole text, used to rank an exact SKU code first. Empty when `text` is empty. */
  exactCode: string
}

const EMPTY_SEARCH: SkuPickerSearch = { text: '', tokenPatterns: [], barcodeKey: null, exactCode: '' }

/** Parses the raw text of the picker's search box. Never throws; empty input gives an empty search. */
export function parseSkuPickerSearch(raw: string | null | undefined): SkuPickerSearch {
  const text = cleanSearchText(raw ?? '')
  if (text.length === 0) return { ...EMPTY_SEARCH, tokenPatterns: [] }
  const words = text
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .slice(0, SKU_PICKER_MAX_TOKENS)
  const key = text.length <= BARCODE_MAX_LENGTH ? barcodeKey(text) : ''
  return {
    text,
    tokenPatterns: words.map((w) => `%${escapeLikeText(w)}%`),
    barcodeKey: key.length > 0 ? key : null,
    exactCode: text.toLowerCase(),
  }
}
