import { isRedirect } from '@tanstack/react-router'
import { describe, expect, it } from 'vitest'
import type { PermissionCode } from '~/modules/identity/shared'
import {
  adminForbiddenHref,
  adminGuard,
  adminUnavailableHref,
  reportsIndexRedirect,
  stockDocumentsIndexRedirect,
  stockOverviewGuard,
  supplierManageGuard,
} from './guard'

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

describe('adminGuard', () => {
  it('lets a member with a listed permission through', () => {
    const guard = adminGuard('prices')
    expect(() =>
      guard({ params: { tenant: 'acme' }, context: { session: { permissions: ['catalog.manage'] } } }),
    ).not.toThrow()
  })

  it('redirects to the access denied page and carries the access id', () => {
    const error = thrown(() =>
      adminGuard('prices')({
        params: { tenant: 'acme' },
        context: { session: { permissions: ['report.view'] } },
      }),
    )
    expect(isRedirect(error)).toBe(true)
    expect(redirectTarget(error)).toBe('/acme/admin/forbidden?from=prices')
  })

  it('treats a missing session as no permissions', () => {
    const error = thrown(() =>
      adminGuard('audit')({ params: { tenant: 'acme' }, context: { session: null } }),
    )
    expect(isRedirect(error)).toBe(true)
    expect(redirectTarget(error)).toBe('/acme/admin/forbidden?from=audit')
  })

  it('lets everyone through a rule without permissions', () => {
    expect(() =>
      adminGuard('dashboard')({ params: { tenant: 'acme' }, context: { session: null } }),
    ).not.toThrow()
  })

  it('lower-cases the tenant slug in the denied URL', () => {
    expect(adminForbiddenHref('ACME', 'audit')).toBe('/acme/admin/forbidden?from=audit')
  })

  it('sends a RETAIL tenant to the unavailable page for an F&B-only page', () => {
    const error = thrown(() =>
      adminGuard('tables')({
        params: { tenant: 'acme' },
        context: { session: { permissions: ['catalog.manage'], businessType: 'RETAIL' } },
      }),
    )
    expect(isRedirect(error)).toBe(true)
    expect(redirectTarget(error)).toBe('/acme/admin/unavailable?from=tables')
  })

  it('lets FNB, BOTH and a session without a type through an F&B-only page', () => {
    for (const businessType of ['FNB', 'BOTH', undefined] as const) {
      expect(() =>
        adminGuard('tables')({
          params: { tenant: 'acme' },
          context: { session: { permissions: ['catalog.manage'], businessType } },
        }),
      ).not.toThrow()
    }
  })

  it('checks permission before business type', () => {
    const error = thrown(() =>
      adminGuard('tables')({
        params: { tenant: 'acme' },
        context: { session: { permissions: ['report.view'], businessType: 'RETAIL' } },
      }),
    )
    expect(redirectTarget(error)).toBe('/acme/admin/forbidden?from=tables')
    expect(adminUnavailableHref('ACME', 'tables')).toBe('/acme/admin/unavailable?from=tables')
  })
})

describe('stockOverviewGuard', () => {
  const args = (permissions: readonly PermissionCode[]) => ({
    params: { tenant: 'acme' },
    context: { session: { permissions } },
  })

  it('lets a member with report.view through', () => {
    expect(() => stockOverviewGuard(args(['report.view']))).not.toThrow()
  })

  it('sends a warehouse-only member to the documents page', () => {
    const error = thrown(() => stockOverviewGuard(args(['inventory.manage'])))
    expect(isRedirect(error)).toBe(true)
    expect(redirectTarget(error)).toBe('/acme/admin/stock/documents')
  })

  it('sends a member with neither permission to the access denied page', () => {
    const error = thrown(() => stockOverviewGuard(args(['catalog.view'])))
    expect(redirectTarget(error)).toBe('/acme/admin/forbidden?from=stockOverview')
  })

  it('lets a member with both permissions open the overview', () => {
    expect(() => stockOverviewGuard(args(['report.view', 'inventory.manage']))).not.toThrow()
  })
})

describe('reportsIndexRedirect', () => {
  it('redirects to the first report page the member may open', () => {
    const error = thrown(() =>
      reportsIndexRedirect({
        params: { tenant: 'acme' },
        context: { session: { permissions: ['report.view'] } },
      }),
    )
    expect(isRedirect(error)).toBe(true)
    expect(redirectTarget(error)).toBe('/acme/admin/reports/sales')
  })

  it('redirects to the access denied page when no report is allowed', () => {
    const error = thrown(() =>
      reportsIndexRedirect({ params: { tenant: 'acme' }, context: { session: null } }),
    )
    expect(redirectTarget(error)).toBe('/acme/admin/forbidden?from=reportSales')
  })
})

describe('stockDocumentsIndexRedirect', () => {
  it('redirects to the first document type the member may open', () => {
    const error = thrown(() =>
      stockDocumentsIndexRedirect({
        params: { tenant: 'acme' },
        context: { session: { permissions: ['inventory.stock_adjust'] } },
      }),
    )
    expect(isRedirect(error)).toBe(true)
    expect(redirectTarget(error)).toBe('/acme/admin/stock/documents/stock-adjustments')
  })

  it('redirects to the access denied page when no document type is allowed', () => {
    const error = thrown(() =>
      stockDocumentsIndexRedirect({ params: { tenant: 'acme' }, context: { session: null } }),
    )
    expect(redirectTarget(error)).toBe('/acme/admin/forbidden?from=stockDocuments')
  })
})

describe('supplierManageGuard', () => {
  it('lets a member with supplier.manage through', () => {
    expect(() =>
      supplierManageGuard({
        params: { tenant: 'acme' },
        context: { session: { permissions: ['inventory.manage', 'supplier.manage'] as PermissionCode[] } },
      }),
    ).not.toThrow()
  })

  it('sends a member without supplier.manage to the supplier list', () => {
    const error = thrown(() =>
      supplierManageGuard({
        params: { tenant: 'acme' },
        context: { session: { permissions: ['inventory.manage'] as PermissionCode[] } },
      }),
    )
    expect(isRedirect(error)).toBe(true)
    expect(redirectTarget(error)).toBe('/acme/admin/stock/documents/suppliers')
  })
})
