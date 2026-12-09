import { redirect } from '@tanstack/react-router'

type Flat = string | number | boolean | undefined | null

/**
 * The clean query string for a validated search object: keys in object order, values as plain strings,
 * and every key dropped when it is empty or equals its default. Only flat values are supported.
 */
export function canonicalSearchString(parsed: object, defaults: object = {}): string {
  const defaultMap = defaults as Record<string, unknown>
  const params = new URLSearchParams()
  for (const [key, raw] of Object.entries(parsed as Record<string, unknown>)) {
    const value = raw as Flat
    if (value === undefined || value === null || value === '') continue
    if (typeof value === 'object') continue
    if (value === (defaultMap[key] as Flat)) continue
    params.set(key, String(value))
  }
  return params.toString()
}

function normalized(searchStr: string): string {
  return [...new URLSearchParams(searchStr).entries()]
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('&')
}

/** True when the raw search differs from the canonical one, ignoring the order of the params. */
export function needsCanonicalRedirect(rawSearchStr: string, canonical: string): boolean {
  return normalized(rawSearchStr) !== normalized(canonical)
}

interface CanonicalArgs {
  search: object
  location: { pathname: string; searchStr: string; hash?: string }
}

/**
 * Route `beforeLoad` helper: when the URL search is not in canonical form, replaces it with the clean
 * form. `defaults` is the schema output for an empty search (`schema.parse({})`). Run it AFTER the
 * access guard so a forbidden member is sent to the access denied page first.
 */
export function canonicalSearchGuard(defaults: object) {
  return ({ search, location }: CanonicalArgs): void => {
    const canonical = canonicalSearchString(search, defaults)
    if (!needsCanonicalRedirect(location.searchStr, canonical)) return
    const hash = location.hash ? `#${location.hash.replace(/^#/, '')}` : ''
    throw redirect({
      href: `${location.pathname}${canonical ? `?${canonical}` : ''}${hash}`,
    })
  }
}
