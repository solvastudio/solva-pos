import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { Button, Chip, Plus, type DataTableColumn } from '~/components/ui'
import { getAdjFn, listAdjFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import type { BusinessType } from '~/modules/identity/shared'
import { fromAdjDetail, type AdjFormState } from './adj-form-state'
import { AdjDetailPanel } from './AdjDetailPanel'
import { AdjForm } from './AdjForm'
import type { AdjListRowView } from './stock-doc-types'
import { formatOutletName, stockDocStatusChip, useOutletOptions, useStockInvalidate } from './stock-shared'

export interface StockAdjustmentsTabProps {
  canViewCost: boolean
  businessType: BusinessType
}

export function StockAdjustmentsTab({ canViewCost, businessType }: StockAdjustmentsTabProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()

  const listQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'adj'],
    queryFn: () => listAdjFn({ data: {} }),
  })

  const [editing, setEditing] = useState<AdjFormState | null | 'new'>(null)
  const [detailId, setDetailId] = useState<string | null>(null)

  const openRow = async (row: AdjListRowView) => {
    if (row.status === 'DRAFT') {
      const detail = await getAdjFn({ data: { id: row.id } })
      setEditing(fromAdjDetail(detail))
      return
    }
    setDetailId(row.id)
  }

  const columns: readonly DataTableColumn<AdjListRowView>[] = [
    {
      id: 'docNo',
      header: t('admin.stock.colDocNo'),
      cell: (r) => (
        <button
          type="button"
          className="font-mono text-action-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          onClick={() => void openRow(r)}
        >
          {r.docNo}
        </button>
      ),
    },
    { id: 'date', header: t('admin.stock.colDate'), cell: (r) => r.businessDate },
    {
      id: 'outlet',
      header: t('admin.stock.colOutlet'),
      cell: (r) => formatOutletName(outlets, r.outletId, t('admin.stock.otherOutlet')),
    },
    {
      id: 'reason',
      header: t('admin.stock.adj.reasonLabel'),
      cell: (r) => t(`admin.stock.adj.reason.${r.reason}`),
    },
    {
      id: 'lineCount',
      header: t('admin.stock.adj.colLines'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="font-mono tabular-nums">{r.lineCount}</span>,
    },
    {
      id: 'status',
      header: t('admin.stock.colStatus'),
      cell: (r) => <Chip status={stockDocStatusChip(r.status)} label={r.status} size="sm" />,
    },
  ]

  if (editing !== null) {
    return (
      <AdjForm
        initial={editing === 'new' ? null : editing}
        canViewCost={canViewCost}
        businessType={businessType}
        onDone={() => {
          setEditing(null)
          void invalidate()
        }}
      />
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Button
          variant="primary"
          size="md"
          leadingIcon={<Plus className="size-4" aria-hidden="true" />}
          onClick={() => setEditing('new')}
        >
          {t('admin.stock.adj.newAction')}
        </Button>
      </div>
      <DataTableCmp10<AdjListRowView>
        caption={t('admin.stock.tabStockAdjustments')}
        columns={columns}
        rows={listQuery.data ?? []}
        getRowKey={(r) => r.id}
        loading={listQuery.isLoading}
        emptyTitle={t('admin.stock.emptyTitle')}
      />
      <AdjDetailPanel adjId={detailId} canViewCost={canViewCost} onClose={() => setDetailId(null)} />
    </div>
  )
}
