import { describe, expect, it } from 'vitest'
import { copySetCookieHeaders } from './copy-set-cookie-headers'

describe('copySetCookieHeaders', () => {
  it('copies each Set-Cookie header separately', () => {
    const from = new Headers()
    from.append('Set-Cookie', 'a=1; Path=/')
    from.append('Set-Cookie', 'b=2; Path=/')
    const to = new Headers()

    copySetCookieHeaders(from, to)

    expect(to.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/'])
  })

  it('falls back to the joined header when getSetCookie is missing', () => {
    const from = { get: (name: string) => (name === 'set-cookie' ? 'a=1' : null) } as unknown as Headers
    const to = new Headers()

    copySetCookieHeaders(from, to)

    expect(to.getSetCookie()).toEqual(['a=1'])
  })

  it('copies nothing when there is no cookie', () => {
    const to = new Headers()
    copySetCookieHeaders(new Headers(), to)
    expect(to.getSetCookie()).toEqual([])
  })
})
