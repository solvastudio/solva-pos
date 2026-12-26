import { describe, expect, it } from 'vitest'
import { canonicalizePath } from './canonical-path'
import { tenantHref } from './tenant-href'

describe('lib/tenancy (V-38)', () => {
  it('canonicalizePath lowercases slug segment, strips trailing slash, and collapses slashes', () => {
    expect(canonicalizePath('/ACME/pos')).toEqual({ changed: true, pathname: '/acme/pos' })
    expect(canonicalizePath('/acme/pos/')).toEqual({ changed: true, pathname: '/acme/pos' })
    expect(canonicalizePath('/acme')).toEqual({ changed: false, pathname: '/acme' })
    expect(canonicalizePath('/')).toEqual({ changed: false, pathname: '/' })
    expect(canonicalizePath('/Acme/')).toEqual({ changed: true, pathname: '/acme' })
    expect(canonicalizePath('//acme//pos')).toEqual({ changed: true, pathname: '/acme/pos' })
    expect(canonicalizePath('/acme/Bar')).toEqual({ changed: false, pathname: '/acme/Bar' })
  })

  it('tenantHref builds tenant-scoped sub-path URLs', () => {
    expect(tenantHref('acme', '')).toBe('/acme')
    expect(tenantHref('acme', '/pos')).toBe('/acme/pos')
    expect(tenantHref('ACME', '/admin/products')).toBe('/acme/admin/products')
  })
})
