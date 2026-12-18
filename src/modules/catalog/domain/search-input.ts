/**
 * Search text handling for the back-office catalog search boxes (BR-CAT-056).
 * Pure and deterministic; the server turns the result into SQL.
 */
import { BARCODE_MAX_LENGTH, barcodeKey } from './barcode'

/** Longest search text the catalog search boxes use; longer input is cut. */
export const CATALOG_SEARCH_MAX_LENGTH = 80

export interface CatalogSearchTerm {
  /** Cleaned text: no control characters, trimmed, at most CATALOG_SEARCH_MAX_LENGTH characters. */
  text: string
  /** `ILIKE` pattern (`%text%`) in which `\`, `%` and `_` are escaped as literal characters. */
  likePattern: string
  /** Exact-match barcode key for `text`, or null when `text` is longer than a barcode can be. */
  barcodeKey: string | null
}

/** Removes control characters (scanners append Tab/Enter), trims, and cuts to the maximum length. */
export function cleanSearchText(raw: string): string {
  return raw.replace(/\p{Cc}/gu, '').trim().slice(0, CATALOG_SEARCH_MAX_LENGTH).trimEnd()
}

/** Escapes `\`, `%` and `_` so that `ILIKE` treats them as ordinary characters (backslash is the default escape). */
export function escapeLikeText(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&')
}

/** Returns null when nothing is left to search for after cleaning. */
export function parseCatalogSearch(raw: string | null | undefined): CatalogSearchTerm | null {
  const text = cleanSearchText(raw ?? '')
  if (text.length === 0) return null
  return {
    text,
    likePattern: `%${escapeLikeText(text)}%`,
    barcodeKey: text.length <= BARCODE_MAX_LENGTH ? barcodeKey(text) : null,
  }
}
