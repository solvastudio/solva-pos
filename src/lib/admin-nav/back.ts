import { z } from 'zod'
import { safeReturnTo } from '~/lib/safe-redirect'
import type { AdminPath } from './access'

/** Longest `back` value that is written to or read from a URL. */
export const MAX_BACK_LENGTH = 1000

/**
 * Zod shape for the `back` search param. Anything that is not a short string becomes `undefined`.
 * Spread into the page schema: `z.object({ ...backSearchShape, ...other })`.
 */
export const backSearchShape = {
  back: z.preprocess(
    (value) => (typeof value === 'string' && value.length <= MAX_BACK_LENGTH ? value : undefined),
    z.string().optional(),
  ),
}

export interface BackTarget {
  /** Path below the tenant slug, for example `/admin/catalog`. */
  path: AdminPath
  /** Flat string search params of the target. */
  search: Record<string, string>
}

/**
 * Turns a raw `back` value into a safe in-app target, or `null` when it is missing or unsafe.
 * Only same-origin paths under `/<slug>/admin` are accepted (see `safeReturnTo`).
 */
export function parseBack(raw: string | undefined, slug: string): BackTarget | null {
  if (!raw) return null
  const fallback = `/${slug.trim().toLowerCase()}/admin`
  const safe = safeReturnTo(raw, slug)
  // `safeReturnTo` answers with the admin root for anything it rejects; accept that answer only when
  // the caller really asked for the admin root.
  if (safe === fallback && raw.trim().toLowerCase().split(/[?#]/)[0] !== fallback) return null

  const url = new URL(safe, 'https://solva.invalid')
  const path = url.pathname.slice(`/${slug.trim().toLowerCase()}`.length) as AdminPath
  const search: Record<string, string> = {}
  url.searchParams.forEach((value, key) => {
    search[key] = value
  })
  return { path, search }
}

/**
 * Builds the `back` value that points to the current location, without the location's own `back`
 * (one level only). Returns `undefined` when the result would be too long.
 */
export function buildBack(location: { pathname: string; searchStr: string }): string | undefined {
  const params = new URLSearchParams(location.searchStr)
  params.delete('back')
  const rest = params.toString()
  const value = rest ? `${location.pathname}?${rest}` : location.pathname
  return value.length <= MAX_BACK_LENGTH ? value : undefined
}
