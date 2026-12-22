/**
 * Pure barcode helpers shared by server, POS and back-office (BR-CAT-026/027, AD-41).
 * Deterministic: no clock, no randomness, no I/O.
 */

/** Maximum stored barcode length (PRD Lampiran C). */
export const BARCODE_MAX_LENGTH = 64

/** Technical guard: maximum active barcodes per (SKU, UOM) row (BR-CAT-025). */
export const MAX_BARCODES_PER_SKU_UOM = 50

/** GS1 in-store prefix used for generated internal EAN-13 codes (BR-CAT-027). */
export const INTERNAL_BARCODE_PREFIX = '20'

/** Largest sequence that still fits the 10-digit body of an internal EAN-13. */
export const INTERNAL_BARCODE_MAX_SEQUENCE = 9_999_999_999

const DIGITS_ONLY = /^\d+$/
const GTIN_LENGTHS: ReadonlySet<number> = new Set([8, 12, 13, 14])

export type BarcodeWarning = 'CHECK_DIGIT_INVALID' | 'SCALE_PREFIX_RESERVED'

/** True when the trimmed code is all digits with a GTIN length (8, 12, 13 or 14). */
export function isGtinCandidate(raw: string): boolean {
  const value = raw.trim()
  return DIGITS_ONLY.test(value) && GTIN_LENGTHS.has(value.length)
}

/**
 * Folds ASCII letters A-Z to a-z and leaves every other character untouched.
 * ASCII only on purpose: the SQL migration folds with `translate()` over the same 26 letters,
 * so JavaScript and PostgreSQL always agree (locale-dependent `lower()` could differ).
 */
function foldAsciiCase(value: string): string {
  return value.replace(/[A-Z]/g, (c) => c.toLowerCase())
}

/**
 * Matching key used for uniqueness and scan lookup (BR-CAT-026): GTIN candidates are
 * left-padded with zeros to 14 digits (GTIN-14); every other code is the trimmed input
 * with ASCII letters folded to lower case, so barcodes are not case sensitive.
 */
export function barcodeKey(raw: string): string {
  const value = raw.trim()
  return isGtinCandidate(value) ? value.padStart(14, '0') : foldAsciiCase(value)
}

/**
 * Key as computed before barcodes became case insensitive: same as `barcodeKey` but without
 * the case folding. Only the POS lookup uses it, to find rows a device pulled before the
 * re-key migration reached it.
 * shortcut: transition helper, remove together with its caller in POS `findByBarcode` one release after the re-key migration ships.
 */
export function legacyBarcodeKey(raw: string): string {
  const value = raw.trim()
  return isGtinCandidate(value) ? value.padStart(14, '0') : value
}

/**
 * GS1 mod-10 check digit for `body` (all digits except the check digit).
 * Weights alternate 3, 1, 3, ... starting from the rightmost body digit.
 */
export function gtinCheckDigit(body: string): number {
  if (!DIGITS_ONLY.test(body)) {
    throw new Error('GTIN body must contain digits only')
  }
  let sum = 0
  for (let i = 0; i < body.length; i += 1) {
    const digit = body.charCodeAt(body.length - 1 - i) - 48
    sum += digit * (i % 2 === 0 ? 3 : 1)
  }
  return (10 - (sum % 10)) % 10
}

/**
 * Returns true/false for GTIN candidates and null for codes that are not GTIN-shaped
 * (no check digit rule applies to them).
 */
export function hasValidGtinCheckDigit(raw: string): boolean | null {
  const value = raw.trim()
  if (!isGtinCandidate(value)) {
    return null
  }
  const body = value.slice(0, -1)
  const check = value.charCodeAt(value.length - 1) - 48
  return gtinCheckDigit(body) === check
}

/** 13-digit codes starting with 21..29 are reserved for scale (weight/price) barcodes. */
export function isScaleReservedPrefix(raw: string): boolean {
  const value = raw.trim()
  if (value.length !== 13 || !DIGITS_ONLY.test(value)) {
    return false
  }
  const prefix = Number(value.slice(0, 2))
  return prefix >= 21 && prefix <= 29
}

/** Auto barcodes are for shelf goods: never for F&B menu items or inactive products and SKUs (BR-CAT-062). */
export function canAutoBarcode(
  product: { productType: string; isActive: boolean },
  skuIsActive: boolean,
): boolean {
  return product.productType !== 'MENU_FNB' && product.isActive && skuIsActive
}

/** Builds the internal EAN-13 for a sequence number: '20' + 10-digit sequence + check digit. */
export function buildInternalEan13(sequence: number): string {
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > INTERNAL_BARCODE_MAX_SEQUENCE) {
    throw new Error('Internal barcode sequence out of range')
  }
  const body = `${INTERNAL_BARCODE_PREFIX}${String(sequence).padStart(10, '0')}`
  return `${body}${gtinCheckDigit(body)}`
}

/** Non-blocking warnings shown before saving a manually typed barcode. */
export function barcodeWarnings(raw: string): BarcodeWarning[] {
  const warnings: BarcodeWarning[] = []
  if (hasValidGtinCheckDigit(raw) === false) {
    warnings.push('CHECK_DIGIT_INVALID')
  }
  if (isScaleReservedPrefix(raw)) {
    warnings.push('SCALE_PREFIX_RESERVED')
  }
  return warnings
}
