import { Outlet, useRouterState } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NavTabs } from '~/components/admin/NavTabs'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { Button, EmptyState, Inbox } from '~/components/ui'
import { buttonVariants } from '~/components/ui/Button'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useTranslate } from '~/hooks/use-translate'
import {
  parseStockDocPath,
  stockDocListPath,
  visibleStockDocTypes,
} from '~/lib/admin-nav/stock-docs'
import type { PermissionCode } from '~/modules/identity/shared'
import { StockDocsNavContext } from './stock-docs-context'

/**
 * SCR-A06 shell: the switcher between document types (links, one route each), the "blocked by stocktake"
 * banner, and the page of the current route. Every action calls a server service; validation and
 * figures live entirely on the server.
 */
export interface StockDocumentsLayoutProps {
  permissions: readonly PermissionCode[]
}

export function StockDocumentsLayout({ permissions }: StockDocumentsLayoutProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const { slug } = useCurrentTenant()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const [blockDocNo, setBlockDocNo] = useState<string | null>(null)

  const types = visibleStockDocTypes(permissions)
  const parsed = parseStockDocPath(pathname, slug)

  return (
    <StockDocsNavContext.Provider
      value={{
        showStocktakeBlock: setBlockDocNo,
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
              <TenantPathLink
                path={stockDocListPath('stocktakes')}
                className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                onClick={() => setBlockDocNo(null)}
              >
                {t('admin.stock.openStocktake')}
              </TenantPathLink>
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
            {parsed?.page === 'list' ? (
              <NavTabs
                items={types.map((type) => ({
                  id: type.id,
                  label: translate(type.labelKey),
                  path: stockDocListPath(type.id),
                }))}
                activeId={parsed.type}
                ariaLabel={t('admin.stock.documentsLabel')}
              />
            ) : null}
            <Outlet />
          </>
        )}
      </div>
    </StockDocsNavContext.Provider>
  )
}
