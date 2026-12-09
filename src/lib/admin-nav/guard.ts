import { redirect } from '@tanstack/react-router'
import { tenantHref } from '~/lib/tenancy/tenant-href'
import type { BusinessType, PermissionCode } from '~/modules/identity/shared'
import {
  canAccess,
  firstAllowedNavPath,
  isAvailableForBusinessType,
  type AdminAccessId,
} from './access'
import { firstStockDocType, stockDocListPath } from './stock-docs'

interface GuardArgs {
  params: { tenant: string }
  context: {
    session?: { permissions: readonly PermissionCode[]; businessType?: BusinessType } | null
  }
}

/** URL of the access denied page; `from` only carries the access id for the operational log. */
export function adminForbiddenHref(tenant: string, from: AdminAccessId): string {
  return `${tenantHref(tenant, '/admin/forbidden')}?from=${from}`
}

/** URL of the page shown when the tenant's business type does not use the requested page. */
export function adminUnavailableHref(tenant: string, from: AdminAccessId): string {
  return `${tenantHref(tenant, '/admin/unavailable')}?from=${from}`
}

/**
 * Route `beforeLoad` for a guarded back-office page. A member without any of the permissions
 * listed for `id` in `ADMIN_ACCESS` is redirected to the access denied page; a member who may
 * open the page but whose tenant's business type does not use it goes to the unavailable page.
 */
export function adminGuard(id: AdminAccessId) {
  return ({ params, context }: GuardArgs): void => {
    const permissions = context.session?.permissions ?? []
    if (!canAccess(id, permissions)) {
      throw redirect({ href: adminForbiddenHref(params.tenant, id) })
    }
    if (!isAvailableForBusinessType(id, context.session?.businessType ?? 'BOTH')) {
      throw redirect({ href: adminUnavailableHref(params.tenant, id) })
    }
  }
}

/**
 * `beforeLoad` of the stock overview. A member who manages stock but holds no report permission
 * (a warehouse role) is sent to the documents page instead of the access denied page.
 */
export function stockOverviewGuard(args: GuardArgs): void {
  const permissions = args.context.session?.permissions ?? []
  if (!canAccess('stockOverview', permissions) && canAccess('stockDocuments', permissions)) {
    throw redirect({ href: tenantHref(args.params.tenant, '/admin/stock/documents') })
  }
  adminGuard('stockOverview')(args)
}

/**
 * `beforeLoad` of the report parent URL: always redirects, to the first report the member may
 * open, or to the access denied page when there is none.
 */
export function reportsIndexRedirect({ params, context }: GuardArgs): never {
  const target = firstAllowedNavPath(
    ['reportSales', 'reportShifts', 'reportOperations', 'reportPurchases'],
    context.session?.permissions ?? [],
  )
  throw redirect({
    href: target
      ? tenantHref(params.tenant, target)
      : adminForbiddenHref(params.tenant, 'reportSales'),
  })
}

/**
 * `beforeLoad` of the stock documents index URL: always redirects, to the list of the first document
 * type the member may open, or to the access denied page when there is none.
 */
export function stockDocumentsIndexRedirect({ params, context }: GuardArgs): never {
  const first = firstStockDocType(context.session?.permissions ?? [])
  throw redirect({
    href: first
      ? tenantHref(params.tenant, stockDocListPath(first.id))
      : adminForbiddenHref(params.tenant, 'stockDocuments'),
  })
}

/**
 * `beforeLoad` of the supplier form pages: runs after `adminGuard('stockSuppliers')`. A member who may
 * view suppliers but not manage them is sent back to the supplier list.
 */
export function supplierManageGuard({ params, context }: GuardArgs): void {
  const permissions = context.session?.permissions ?? []
  if (!permissions.includes('supplier.manage')) {
    throw redirect({ href: tenantHref(params.tenant, stockDocListPath('suppliers')) })
  }
}
