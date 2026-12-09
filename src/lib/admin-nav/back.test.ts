import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { backSearchShape, buildBack, MAX_BACK_LENGTH, parseBack } from './back'

describe('backSearchShape', () => {
  const schema = z.object(backSearchShape)

  it('keeps a short string', () => {
    expect(schema.parse({ back: '/acme/admin/catalog?page=2' })).toEqual({
      back: '/acme/admin/catalog?page=2',
    })
  })

  it('drops non-strings and over-long strings', () => {
    expect(schema.parse({ back: 5 })).toEqual({ back: undefined })
    expect(schema.parse({ back: 'x'.repeat(MAX_BACK_LENGTH + 1) })).toEqual({ back: undefined })
    expect(schema.parse({})).toEqual({ back: undefined })
  })
})

describe('parseBack', () => {
  it('returns null when missing', () => {
    expect(parseBack(undefined, 'acme')).toBeNull()
    expect(parseBack('', 'acme')).toBeNull()
  })

  it('splits a safe value into path and string search', () => {
    expect(parseBack('/acme/admin/catalog?page=2&q=kopi', 'acme')).toEqual({
      path: '/admin/catalog',
      search: { page: '2', q: 'kopi' },
    })
  })

  it('accepts the admin root', () => {
    expect(parseBack('/acme/admin', 'acme')).toEqual({ path: '/admin', search: {} })
  })

  it('rejects other origins, other tenants and non-admin paths', () => {
    expect(parseBack('https://evil.example/acme/admin', 'acme')).toBeNull()
    expect(parseBack('//evil.example/acme/admin', 'acme')).toBeNull()
    expect(parseBack('/other/admin/catalog', 'acme')).toBeNull()
    expect(parseBack('/acme/pos', 'acme')).toBeNull()
    expect(parseBack('/acme/admin/../pos', 'acme')).toBeNull()
  })
})

describe('buildBack', () => {
  it('joins the path and search', () => {
    expect(buildBack({ pathname: '/acme/admin/catalog', searchStr: '?page=2&q=kopi' })).toBe(
      '/acme/admin/catalog?page=2&q=kopi',
    )
  })

  it('omits an empty search', () => {
    expect(buildBack({ pathname: '/acme/admin/catalog', searchStr: '' })).toBe('/acme/admin/catalog')
  })

  it('never carries the location own back (one level only)', () => {
    expect(
      buildBack({ pathname: '/acme/admin/catalog', searchStr: '?back=%2Facme%2Fadmin&page=2' }),
    ).toBe('/acme/admin/catalog?page=2')
  })

  it('returns undefined when the value is too long', () => {
    expect(
      buildBack({ pathname: '/acme/admin/catalog', searchStr: `?q=${'a'.repeat(MAX_BACK_LENGTH)}` }),
    ).toBeUndefined()
  })
})
