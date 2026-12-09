import { createLink, useParams, type LinkComponent } from '@tanstack/react-router'
import { forwardRef, type AnchorHTMLAttributes } from 'react'

const AnchorBase = forwardRef<HTMLAnchorElement, AnchorHTMLAttributes<HTMLAnchorElement>>(
  (props, ref) => <a ref={ref} {...props} />,
)
AnchorBase.displayName = 'AnchorBase'

const CreatedLink = createLink(AnchorBase)

type AriaCurrent = AnchorHTMLAttributes<HTMLAnchorElement>['aria-current']

const PathAnchorBase = forwardRef<
  HTMLAnchorElement,
  AnchorHTMLAttributes<HTMLAnchorElement> & { explicitAriaCurrent?: AriaCurrent }
>(({ explicitAriaCurrent, 'aria-current': _routerAriaCurrent, ...props }, ref) => (
  <a ref={ref} aria-current={explicitAriaCurrent} {...props} />
))
PathAnchorBase.displayName = 'PathAnchorBase'

const CreatedPathLink = createLink(PathAnchorBase)

/**
 * Typed link below `/$tenant`: `from="/$tenant"` is the default, so `params.tenant` is inherited
 * and only the remaining params are required. `to`, `params` and `search` are checked by `tsc`.
 *
 * Use it for every link whose destination is known when writing the code. It renders a real
 * anchor, so modified clicks, `target`, middle-click and right-click keep native behaviour.
 */
export const TenantLink: LinkComponent<typeof AnchorBase, '/$tenant'> = (props) => (
  <CreatedLink from="/$tenant" {...props} />
)

export interface TenantPathLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  /** Path below the tenant slug, for example `/admin/catalog`. */
  path: `/${string}`
  search?: Record<string, string | number | boolean | undefined>
  replace?: boolean
}

/**
 * Link for destinations that come from data (nav definitions, breadcrumb crumbs). Its `path` cannot
 * be checked by `tsc`, so `tests/arch/tenant-path-routes.test.ts` verifies that every path in the nav
 * definitions exists in the generated route tree.
 */
export function TenantPathLink({
  path,
  search,
  replace,
  'aria-current': ariaCurrent,
  ...rest
}: TenantPathLinkProps) {
  const { tenant } = useParams({ from: '/$tenant' })
  // shortcut: `to` is a runtime string, so the router's literal-route typing is bypassed here only;
  // the arch test above is the safety net. Upgrade when nav definitions carry typed route ids.
  // Forward caller-controlled `aria-current` so TanStack Link's prefix matching does not mark `/admin` active on sub-pages.
  return (
    <CreatedPathLink
      to={`/$tenant${path}` as never}
      params={{ tenant } as never}
      search={search as never}
      replace={replace}
      explicitAriaCurrent={ariaCurrent}
      {...rest}
    />
  )
}
