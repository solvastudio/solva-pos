import { describe, expect, it } from 'vitest'
import { NAV_COLLAPSED_COOKIE, parseNavCollapsed, serializeNavCollapsed } from './collapse-cookie'

describe('parseNavCollapsed', () => {
  it('is false when the header or the cookie is missing', () => {
    expect(parseNavCollapsed(null)).toBe(false)
    expect(parseNavCollapsed(undefined)).toBe(false)
    expect(parseNavCollapsed('')).toBe(false)
    expect(parseNavCollapsed('other=1')).toBe(false)
  })

  it('is true only for the value 1', () => {
    expect(parseNavCollapsed(`${NAV_COLLAPSED_COOKIE}=1`)).toBe(true)
    expect(parseNavCollapsed(`${NAV_COLLAPSED_COOKIE}=0`)).toBe(false)
    expect(parseNavCollapsed(`${NAV_COLLAPSED_COOKIE}=yes`)).toBe(false)
  })

  it('finds the cookie among other cookies', () => {
    expect(parseNavCollapsed(`a=1; ${NAV_COLLAPSED_COOKIE}=1; b=2`)).toBe(true)
    expect(parseNavCollapsed(`a=1;${NAV_COLLAPSED_COOKIE}=0;b=2`)).toBe(false)
  })

  it('does not match a cookie whose name merely ends with the same text', () => {
    expect(parseNavCollapsed(`x_${NAV_COLLAPSED_COOKIE}=1`)).toBe(false)
  })
})

describe('serializeNavCollapsed', () => {
  it('scopes the cookie to the lower-cased tenant path and lasts a year', () => {
    expect(serializeNavCollapsed(true, 'ACME', false)).toBe(
      'admin_nav_collapsed=1; Path=/acme; Max-Age=31536000; SameSite=Lax',
    )
  })

  it('writes 0 when expanded and adds Secure on https', () => {
    expect(serializeNavCollapsed(false, 'acme', true)).toBe(
      'admin_nav_collapsed=0; Path=/acme; Max-Age=31536000; SameSite=Lax; Secure',
    )
  })

  it('round-trips through the parser', () => {
    const written = serializeNavCollapsed(true, 'acme', false).split(';')[0]
    expect(parseNavCollapsed(written)).toBe(true)
  })
})
