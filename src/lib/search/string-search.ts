/**
 * Router-level search param serializer: every value stays a string.
 *
 * The default TanStack serializer JSON-parses values (`?q=123` becomes a number, `?q=true` a boolean)
 * and writes numeric-looking strings with quotes (`?q=%22123%22`). Barcodes and document numbers are
 * numeric strings, so the app keeps them literal and lets Zod schemas convert types.
 *
 * Search params are flat: nested objects and arrays are not supported.
 */

/** Parses `?a=1&b=x` into a flat record of strings. The first occurrence of a repeated key wins. */
export function parseStringSearch(searchStr: string): Record<string, string> {
  const raw = searchStr.startsWith('?') ? searchStr.slice(1) : searchStr
  const out: Record<string, string> = Object.create(null)
  new URLSearchParams(raw).forEach((value, key) => {
    if (!(key in out)) out[key] = value
  })
  return out
}

/**
 * Builds `?a=1&b=x` from a flat record. `undefined` and `null` are skipped; numbers and booleans are
 * written with `String(value)`. Objects and arrays throw so a nested value is caught in development.
 */
export function stringifyStringSearch(search: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(search)) {
    if (value === undefined || value === null) continue
    if (typeof value === 'object') {
      throw new TypeError(`Search param "${key}" must be a string, number or boolean`)
    }
    params.set(key, String(value))
  }
  const text = params.toString()
  return text === '' ? '' : `?${text}`
}
