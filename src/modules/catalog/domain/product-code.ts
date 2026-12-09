import { deriveValueCode, fitSkuCode } from './variants'

/** Prefix used when a product name yields no usable characters (BR-CAT-049). */
export const PRODUCT_CODE_FALLBACK_PREFIX = 'ITEM'
export const PRODUCT_CODE_PREFIX_MAX_LENGTH = 4
export const PRODUCT_CODE_NUMBER_MIN_DIGITS = 4
/** Largest number that still matches the generated-code shape (9 digits, BR-CAT-049). */
export const PRODUCT_CODE_MAX_NUMBER = 999_999_999
/**
 * Candidate numbers checked per query when looking for the next free code. A saved generated code that is
 * further than this above the counter is not trusted to raise it (a client could send any number).
 */
export const PRODUCT_CODE_SUGGESTION_WINDOW = 50

/** A code the generator can produce: 1-4 uppercase letters/digits, a dash, then 4-9 digits. */
const AUTO_CODE_RE = /^([A-Z0-9]{1,4})-(\d{4,9})$/

/**
 * Derives the code prefix from a product name (BR-CAT-049 item 1): uppercase, no diacritics, split into
 * `[A-Z0-9]+` words. Uses the first word (max 4 chars); when the first word is shorter than 3 chars,
 * all words are joined first. No usable word falls back to `ITEM`.
 */
export function deriveProductCodePrefix(name: string): string {
  const words = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((w) => w.length > 0)
  const first = words[0]
  if (first === undefined) {
    return PRODUCT_CODE_FALLBACK_PREFIX
  }
  const base = first.length >= 3 ? first : words.join('')
  return base.slice(0, PRODUCT_CODE_PREFIX_MAX_LENGTH)
}

/** `KOPI` + 1 -> `KOPI-0001`; numbers above 9999 simply widen (`KOPI-12345`). */
export function formatProductCode(prefix: string, n: number): string {
  return `${prefix}-${String(n).padStart(PRODUCT_CODE_NUMBER_MIN_DIGITS, '0')}`
}

/** Parses a generator-shaped code; returns null for anything else (lowercase, wrong width, extra text). */
export function parseAutoProductCode(code: string): { prefix: string; n: number } | null {
  const m = AUTO_CODE_RE.exec(code)
  if (!m) {
    return null
  }
  const n = Number(m[2])
  return Number.isSafeInteger(n) && n > 0 ? { prefix: m[1]!, n } : null
}

/** Splits a variant label on `/` and derives one short code segment per part (`S / Merah` -> `S`, `MER`). */
export function variantLabelSegments(variantLabel: string): string[] {
  const parts = variantLabel
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
  return (parts.length > 0 ? parts : ['']).map(deriveValueCode)
}

/** SKU code of a variant row built from the parent code and its label (BR-CAT-051 item 3). */
export function deriveVariantSkuCode(productCode: string, variantLabel: string): string {
  return fitSkuCode(productCode, variantLabelSegments(variantLabel))
}
