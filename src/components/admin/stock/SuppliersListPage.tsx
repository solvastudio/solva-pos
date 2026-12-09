import { useMutation, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { Button, Chip, Plus, useToast, type DataTableColumn } from '~/components/ui'
import { buttonVariants } from '~/components/ui/Button'
import { deleteSupplierFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentBack } from '~/hooks/use-current-back'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { stockDocEditPath, stockDocNewPath } from '~/lib/admin-nav/stock-docs'
import { stockSuppliersQueryOptions } from '~/queries/stock.queries'
import type { SupplierView } from './stock-doc-types'
import { unwrapAction, useStockErrorToast, useStockInvalidate } from './stock-shared'

export interface SuppliersListPageProps {
  /** Holds `supplier.manage` (read by the route from the session). */
  canManage: boolean
}

export function SuppliersListPage({ canManage }: SuppliersListPageProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const back = useCurrentBack()
  const listQuery = useQuery(stockSuppliersQueryOptions(slug, false))

  const deleteMut = useMutation({
    mutationFn: async (id: string) => unwrapAction(await deleteSupplierFn({ data: { id } })),
    onSuccess: async () => {
      toast.show({ tone: 'success', message: t('admin.stock.supplierDeleted') })
      await invalidate()
    },
    onError: showStockError,
  })

  const actionsColumn: DataTableColumn<SupplierView> = {
    id: 'actions',
    header: '',
    cell: (r) => (
      <span className="inline-flex items-center gap-1">
        <TenantPathLink
          path={stockDocEditPath('suppliers', r.id)}
          search={{ back }}
          className={buttonVariants({ variant: 'ghost', size: 'sm' })}
        >
          {t('common.edit')}
        </TenantPathLink>
        {r.isSystem ? null : (
          <Button variant="ghost" size="sm" onClick={() => deleteMut.mutate(r.id)}>
            {t('admin.stock.deleteAction')}
          </Button>
        )}
      </span>
    ),
  }

  const columns: readonly DataTableColumn<SupplierView>[] = [
    {
      id: 'name',
      header: t('admin.stock.colSupplierName'),
      cell: (r) => (
        <span className="inline-flex items-center gap-2">
          <span>{r.name}</span>
          {r.isSystem ? <Chip status="tag" label={t('admin.stock.supplierSystemChip')} size="sm" /> : null}
        </span>
      ),
    },
    { id: 'contact', header: t('admin.stock.colContact'), cell: (r) => r.contact ?? t('common.dash') },
    {
      id: 'pkp',
      header: t('admin.stock.colPkp'),
      cell: (r) => (r.isPkp ? <Chip status="tag" label={t('admin.stock.colPkp')} size="sm" /> : t('common.dash')),
    },
    ...(canManage ? [actionsColumn] : []),
  ]

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-body-sm text-ink-soft">{t('admin.stock.supplierListCaption')}</p>
        {canManage ? (
          <TenantPathLink
            path={stockDocNewPath('suppliers')}
            search={{ back }}
            className={buttonVariants({ variant: 'primary', size: 'md' })}
          >
            <Plus className="size-4" aria-hidden="true" />
            {t('admin.stock.addSupplierAction')}
          </TenantPathLink>
        ) : null}
      </div>
      <DataTableCmp10
        caption={t('admin.stock.supplierListCaption')}
        columns={columns}
        rows={listQuery.data ?? []}
        getRowKey={(r) => r.id}
        loading={listQuery.isLoading}
        emptyTitle={t('admin.stock.emptyTitle')}
      />
    </div>
  )
}
