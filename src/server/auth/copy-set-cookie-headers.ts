/**
 * Copies every `Set-Cookie` header from one `Headers` object to another. Uses `getSetCookie()` when
 * the runtime has it, because `get('set-cookie')` joins several cookies into one invalid value.
 */
export function copySetCookieHeaders(from: Headers, to: Headers): void {
  const getSetCookie = (from as Headers & { getSetCookie?: () => string[] }).getSetCookie
  if (typeof getSetCookie === 'function') {
    for (const cookie of getSetCookie.call(from)) {
      to.append('Set-Cookie', cookie)
    }
    return
  }
  const single = from.get('set-cookie')
  if (single) {
    to.append('Set-Cookie', single)
  }
}
