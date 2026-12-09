import { isRedirect } from '@tanstack/react-router'
import { describe, expect, it } from 'vitest'
import {
  availabilityMatrixSearchSchema,
  priceMatrixSearchSchema,
  productListSearchSchema,
} from '~/lib/filters/catalog'
import {
  canonicalSearchGuard,
  canonicalSearchString,
  needsCanonicalRedirect,
} from './canonical-search'

function thrown(fn: () => void): unknown {
  try {
    fn()
  } catch (error) {
    return error
  }
  return undefined
}

function redirectTarget(error: unknown): string | null {
  const withOptions = error as { options?: { href?: string } }
  return withOptions.options?.href ?? (error as Response).headers?.get('Location') ?? null
}

const CATEGORY = '0190f5a0-0000-7000-8000-000000000001'
const DEFAULTS = productListSearchSchema.parse({})

describe('canonicalSearchString', () => {
  it('drops defaults, empty values and undefined', () => {
    const parsed = productListSearchSchema.parse({ q: '  ', type: 'ALL', page: '1' })
    expect(canonicalSearchString(parsed, DEFAULTS)).toBe('')
  })

  it('keeps non-default values as plain strings in schema order', () => {
    const parsed = productListSearchSchema.parse({ page: '3', q: 'kopi', type: 'RETAIL' })
    expect(canonicalSearchString(parsed, DEFAULTS)).toBe('q=kopi&type=RETAIL&page=3')
  })

  it('writes true booleans', () => {
    const defaults = priceMatrixSearchSchema.parse({})
    const parsed = priceMatrixSearchSchema.parse({ onlyMissing: '1' })
    expect(canonicalSearchString(parsed, defaults)).toBe('onlyMissing=true')
  })

  it('is idempotent for every catalog schema', () => {
    const cases = [
      [productListSearchSchema, { q: ' kopi ', categoryId: CATEGORY, type: 'MENU_FNB', sellable: 'NO', page: '4' }],
      [priceMatrixSearchSchema, { q: 'x', onlyMissing: 'true', page: 2 }],
      [availabilityMatrixSearchSchema, { onlyExceptions: '1', categoryId: CATEGORY }],
    ] as const
    for (const [schema, input] of cases) {
      const defaults = schema.parse({})
      const first = canonicalSearchString(schema.parse(input), defaults)
      const second = canonicalSearchString(
        schema.parse(Object.fromEntries(new URLSearchParams(first))),
        defaults,
      )
      expect(second).toBe(first)
    }
  })
})

describe('needsCanonicalRedirect', () => {
  it('ignores param order and a leading question mark', () => {
    expect(needsCanonicalRedirect('?page=2&q=kopi', 'q=kopi&page=2')).toBe(false)
  })

  it('detects extra, default and invalid params', () => {
    expect(needsCanonicalRedirect('?page=1', '')).toBe(true)
    expect(needsCanonicalRedirect('?utm_source=x', '')).toBe(true)
    expect(needsCanonicalRedirect('?page=abc', '')).toBe(true)
  })

  it('treats an empty raw search and an empty canonical string as equal', () => {
    expect(needsCanonicalRedirect('', '')).toBe(false)
  })
})

describe('canonicalSearchGuard', () => {
  const guard = canonicalSearchGuard(DEFAULTS)
  const base = { pathname: '/acme/admin/catalog' }

  it('does nothing for a clean URL', () => {
    const search = productListSearchSchema.parse({ q: 'kopi' })
    expect(() => guard({ search, location: { ...base, searchStr: '?q=kopi' } })).not.toThrow()
  })

  it('redirects to the clean URL when a default is written out', () => {
    const search = productListSearchSchema.parse({ page: '1', q: 'kopi' })
    const error = thrown(() => guard({ search, location: { ...base, searchStr: '?page=1&q=kopi' } }))
    expect(isRedirect(error)).toBe(true)
    expect(redirectTarget(error)).toBe('/acme/admin/catalog?q=kopi')
  })

  it('redirects to the bare path when nothing remains', () => {
    const search = productListSearchSchema.parse({ junk: 'x' })
    const error = thrown(() => guard({ search, location: { ...base, searchStr: '?junk=x' } }))
    expect(redirectTarget(error)).toBe('/acme/admin/catalog')
  })

  it('keeps the hash', () => {
    const search = productListSearchSchema.parse({})
    const error = thrown(() =>
      guard({ search, location: { ...base, searchStr: '?page=1', hash: 'top' } }),
    )
    expect(redirectTarget(error)).toBe('/acme/admin/catalog#top')
  })
})
