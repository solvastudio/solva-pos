import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { Button, Dialog, Plus, useToast, type DataTableColumn } from '~/components/ui'
import { buttonVariants } from '~/components/ui/Button'
import { deleteProductionBomFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentBack } from '~/hooks/use-current-back'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useLang } from '~/hooks/use-lang'
import { stockDocEditPath, stockDocNewPath } from '~/lib/admin-nav/stock-docs'
import { formatQtyText } from '~/lib/kernel'
import { productionBomsQueryOptions } from '~/queries/stock.queries'
import type { ProductionBomListView } from './stock-doc-types'
import { formatSkuLabel, unwrapAction, useStockErrorToast, useStockInvalidate } from './stock-shared'

export function ProductionBomsListPage() {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const { locale } = useLang()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const back = useCurrentBack()
  const listQuery = useQuery(productionBomsQueryOptions(slug))
  const [pendingDelete, setPendingDelete] = useState<ProductionBomListView | null>(null)

  const deleteMut = useMutation({
    mutationFn: async (id: string) => unwrapAction(await deleteProductionBomFn({ data: { id } })),
    onSuccess: async () => {
      toast.show({ tone: 'success', message: t('admin.stock.bom.deleted') })
      setPendingDelete(null)
      await invalidate()
    },
    onError: showStockError,
  })

  const columns: readonly DataTableColumn<ProductionBomListView>[] = [
    {
      id: 'output',
      header: t('admin.stock.bom.colOutput'),
      cell: (r) => formatSkuLabel({ skuCode: r.outputSkuCode, productName: r.outputName }),
    },
    {
      id: 'yield',
      header: t('admin.stock.bom.colYield'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="font-mono tabular-nums">{`${formatQtyText(r.stdYieldQty, locale)} ${r.baseUomCode}`}</span>,
    },
    {
      id: 'itemCount',
      header: t('admin.stock.bom.colItemCount'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="font-mono tabular-nums">{r.itemCount}</span>,
    },
    {
      id: 'actions',
      header: '',
      cell: (r) => (
        <span className="inline-flex items-center gap-1">
          <TenantPathLink
            path={stockDocEditPath('production-boms', r.id)}
            search={{ back }}
            className={buttonVariants({ variant: 'ghost', size: 'sm' })}
          >
            {t('common.edit')}
          </TenantPathLink>
          <Button variant="ghost" size="sm" onClick={() => setPendingDelete(r)}>
            {t('admin.stock.deleteAction')}
          </Button>
        </span>
      ),
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-h1 font-semibold text-ink">{t('admin.stock.tabProductionBoms')}</h1>
        <TenantPathLink
          path={stockDocNewPath('production-boms')}
          search={{ back }}
          className={buttonVariants({ variant: 'primary', size: 'md' })}
        >
          <Plus className="size-4" aria-hidden="true" />
          {t('admin.stock.bom.addAction')}
        </TenantPathLink>
      </div>
      <DataTableCmp10
        caption={t('admin.stock.bom.listCaption')}
        columns={columns}
        rows={listQuery.data ?? []}
        getRowKey={(r) => r.id}
        loading={listQuery.isLoading}
        emptyTitle={t('admin.stock.bom.empty')}
      />
      <Dialog
        open={pendingDelete !== null}
        onOpenChange={(next) => {
          if (!next && !deleteMut.isPending) setPendingDelete(null)
        }}
        title={t('admin.stock.bom.deleteTitle')}
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={deleteMut.isPending}
              onClick={() => setPendingDelete(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={deleteMut.isPending}
              onClick={() => pendingDelete && deleteMut.mutate(pendingDelete.id)}
            >
              {t('admin.stock.bom.deleteConfirm')}
            </Button>
          </>
        }
      >
        <p className="text-body-sm text-ink-soft">{t('admin.stock.bom.deleteBody')}</p>
      </Dialog>
    </div>
  )
}
