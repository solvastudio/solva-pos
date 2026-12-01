import { describe, expect, it, vi } from 'vitest'
import {
  createAdminForbiddenHandler,
  isFeatureDisabledError,
  isForbiddenError,
} from './forbidden-error'

const FORBIDDEN = new Error('FORBIDDEN#20261201-101500-ab12c')
const DISABLED = new Error('FEATURE_DISABLED#20261201-101500-ab12c')

function setup(pathname: string, navigate = vi.fn((_href: string) => Promise.resolve())) {
  const handler = createAdminForbiddenHandler({ getPathname: () => pathname, navigate })
  return { handler, navigate }
}

describe('isForbiddenError', () => {
  it('recognises the public FORBIDDEN code in an error message', () => {
    expect(isForbiddenError(FORBIDDEN)).toBe(true)
    expect(isForbiddenError(new Error('  FORBIDDEN#abc  '))).toBe(true)
  })

  it('ignores other codes, plain messages and non-errors', () => {
    expect(isForbiddenError(new Error('TIMEOUT#abc'))).toBe(false)
    expect(isForbiddenError(new Error('ADMIN_ACCESS_DENIED#abc'))).toBe(false)
    expect(isForbiddenError(new Error('boom'))).toBe(false)
    expect(isForbiddenError('FORBIDDEN#abc')).toBe(false)
    expect(isForbiddenError(null)).toBe(false)
  })
})

describe('isFeatureDisabledError', () => {
  it('recognises FEATURE_DISABLED and nothing else', () => {
    expect(isFeatureDisabledError(DISABLED)).toBe(true)
    expect(isFeatureDisabledError(FORBIDDEN)).toBe(false)
    expect(isFeatureDisabledError(new Error('boom'))).toBe(false)
    expect(isFeatureDisabledError(null)).toBe(false)
  })
})

describe('createAdminForbiddenHandler', () => {
  it('sends an admin page to the access denied page', () => {
    const { handler, navigate } = setup('/acme/admin/stock')
    handler(FORBIDDEN)
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('/acme/admin/forbidden')
  })

  it('ignores errors that are not forbidden', () => {
    const { handler, navigate } = setup('/acme/admin/stock')
    handler(new Error('TIMEOUT#abc'))
    expect(navigate).not.toHaveBeenCalled()
  })

  it('ignores pages outside the back-office', () => {
    for (const path of ['/acme/pos', '/platform/tenants', '', '/acme']) {
      const { handler, navigate } = setup(path)
      handler(FORBIDDEN)
      expect(navigate).not.toHaveBeenCalled()
    }
  })

  it('ignores the login and access denied pages', () => {
    for (const path of ['/acme/admin/login', '/acme/admin/forbidden']) {
      const { handler, navigate } = setup(path)
      handler(FORBIDDEN)
      expect(navigate).not.toHaveBeenCalled()
    }
  })

  it('navigates once while a navigation is still pending', () => {
    const navigate = vi.fn((_href: string) => new Promise<void>(() => {}))
    const { handler } = setup('/acme/admin/stock', navigate)
    handler(FORBIDDEN)
    handler(FORBIDDEN)
    expect(navigate).toHaveBeenCalledTimes(1)
  })

  it('allows another redirect after the previous navigation settled', async () => {
    const { handler, navigate } = setup('/acme/admin/stock')
    handler(FORBIDDEN)
    await new Promise((resolve) => setTimeout(resolve, 0))
    handler(FORBIDDEN)
    expect(navigate).toHaveBeenCalledTimes(2)
  })

  it('sends a FEATURE_DISABLED query to the feature unavailable page', () => {
    const { handler, navigate } = setup('/acme/admin/tables')
    handler(DISABLED)
    expect(navigate).toHaveBeenCalledWith('/acme/admin/unavailable')
  })

  it('does not redirect again from the access denied or unavailable pages', () => {
    for (const path of ['/acme/admin/forbidden', '/acme/admin/unavailable']) {
      const { handler, navigate } = setup(path)
      handler(DISABLED)
      handler(FORBIDDEN)
      expect(navigate).not.toHaveBeenCalled()
    }
  })

  it('keeps sending FORBIDDEN to the access denied page', () => {
    const { handler, navigate } = setup('/acme/admin/stock')
    handler(FORBIDDEN)
    expect(navigate).toHaveBeenCalledWith('/acme/admin/forbidden')
  })
})
