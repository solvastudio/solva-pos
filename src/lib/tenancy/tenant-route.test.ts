// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { Route } from '~/routes/$tenant'

const resolveTenant = vi.hoisted(() => vi.fn())
vi.mock('~/functions/tenant/resolve.fn', () => ({ resolveTenantFn: resolveTenant }))

describe('/$tenant beforeLoad in the browser', () => {
  it('opens a POS page without waiting for the server', async () => {
    const beforeLoad = Route.options.beforeLoad as unknown as (input: unknown) => Promise<unknown>

    const context = await beforeLoad({
      params: { tenant: 'acme' },
      location: { pathname: '/acme/pos/sell', searchStr: '' },
      cause: 'enter',
    })

    expect(context).toEqual({ tenantStatus: 'active', tenant: { id: '', slug: 'acme', name: 'acme' } })
    expect(resolveTenant).not.toHaveBeenCalled()
  })
})
