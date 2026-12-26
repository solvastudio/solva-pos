import { Outlet, useRouterState } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NavTabs } from '~/components/admin/NavTabs'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { Button, EmptyState, Inbox } from '~/components/ui'
import { buttonVariants } from '~/components/ui/Button'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useTranslate } from '~/hooks/use-translate'
import { canAccess } from '~/lib/admin-nav/access'
import {
  STOCK_DOC_TYPES,
  STOCK_SECTION_NAV_IDS,
  parseStockDocPath,
  stockDocListPath,
  visibleStockDocTypes,
} from '~/lib/admin-nav/stock-docs'
import type { PermissionCode } from '~/modules/identity/shared'
import { StockDocsNavContext, useSectionOutletFilter } from './stock-docs-context'

/**
 * SCR-A06 shell: the switcher between the pages of one stock menu (links, one route each), the "blocked
 * by stocktake" banner, and the page of the current route. Every action calls a server service;
 * validation and figures live entirely on the server.
 */
export interface StockDocumentsLayoutProps {
  permissions: readonly PermissionCode[]
}

export function StockDocumentsLayout({ permissions }: StockDocumentsLayoutProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const { slug } = useCurrentTenant()
  // Read the page on screen, not the destination: while the next page loads, the tabs and the filters
  // must stay with the page that is still shown.
  const pathname = useRouterState({ select: (s) => s.matches[s.matches.length - 1]!.pathname })
  const from = useRouterState({ select: (s) => (s.matches[s.matches.length - 1]!.search as { from?: string }).from })
  const to = useRouterState({ select: (s) => (s.matches[s.matches.length - 1]!.search as { to?: string }).to })
  const [blockDocNo, setBlockDocNo] = useState<string | null>(null)

  const types = visibleStockDocTypes(permissions)
  const parsed = parseStockDocPath(pathname, slug)
  const section = STOCK_DOC_TYPES.find((type) => type.id === parsed?.type)?.section ?? null
  // The tabs only switch between the pages of one sidebar menu.
  const tabs = types.filter((type) => type.section === section)
  const [outletId, setOutletId] = useSectionOutletFilter(section)

  return (
    <StockDocsNavContext.Provider
      value={{
        showStocktakeBlock: setBlockDocNo,
        outletId,
        setOutletId,
      }}
    >
      <div className="flex flex-col gap-4">
        {blockDocNo ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-danger-solid bg-danger-soft p-3 text-body-sm text-danger-ink"
          >
            <span>{t('admin.stock.err.blockedByStocktake', { docNo: blockDocNo })}</span>
            <div className="flex items-center gap-2">
              {canAccess('stockStocktakes', permissions) ? (
                <TenantPathLink
                  path={stockDocListPath('stocktakes')}
                  className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  onClick={() => setBlockDocNo(null)}
                >
                  {t('admin.stock.openStocktake')}
                </TenantPathLink>
              ) : null}
              <Button variant="ghost" size="sm" onClick={() => setBlockDocNo(null)}>
                {t('common.close')}
              </Button>
            </div>
          </div>
        ) : null}
        {types.length === 0 ? (
          <EmptyState icon={<Inbox className="size-10" aria-hidden="true" />} title={t('admin.stock.documentsLabel')} />
        ) : (
          <>
            {/* The switcher is only for list pages; detail and form pages have their own back link. */}
            {parsed?.page === 'list' && section && tabs.length > 1 ? (
              <NavTabs
                items={tabs.map((type) => ({
                  id: type.id,
                  label: translate(type.labelKey),
                  path: stockDocListPath(type.id),
                  // The date range follows the member to the other pages that filter by date.
                  search: type.dated ? { from, to } : undefined,
                }))}
                activeId={parsed.type}
                ariaLabel={translate(`admin.nav.${STOCK_SECTION_NAV_IDS[section]}`)}
              />
            ) : null}
            <Outlet />
          </>
        )}
      </div>
    </StockDocsNavContext.Provider>
  )
}
