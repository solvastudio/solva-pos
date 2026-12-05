import { cmpQty, normalizeQty, parseQty } from '~/lib/kernel'

const FACTOR_RE = /^\d+(\.\d{1,4})?$/
const ZERO = parseQty('0')

/** Canonical UOM factor (`'24'`, `'1.5'`) when `raw` is a plain positive decimal, else `null`. */
export function normalizePositiveFactor(raw: string): string | null {
  const trimmed = raw.trim()
  if (!FACTOR_RE.test(trimmed)) return null
  try {
    const qty = parseQty(trimmed)
    return cmpQty(qty, ZERO) > 0 ? normalizeQty(qty) : null
  } catch {
    return null
  }
}
