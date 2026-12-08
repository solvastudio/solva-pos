import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { Button, Chip, Plus, type DataTableColumn } from '~/components/ui'
import { getGrrFn, listGrLineNetStatesFn, listGrrFn, listSuppliersFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { fromGrrDetail, type GrrFormState } from './grr-form-state'
import { GrrDetailPanel } from './GrrDetailPanel'
import { GrrForm } from './GrrForm'
import type { GrrListRowView } from './stock-doc-types'
import { formatOutletName, stockDocStatusChip, useOutletOptions, useStockInvalidate } from './stock-shared'

export interface PurchaseReturnsTabProps {
  canViewCost: boolean
  prefillGoodsReceiptId: string | null
  onPrefillConsumed: () => void
}

export function PurchaseReturnsTab({
  canViewCost,
  prefillGoodsReceiptId,
  onPrefillConsumed,
}: PurchaseReturnsTabProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()

  const suppliersQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'suppliers', true],
    queryFn: () => listSuppliersFn({ data: { includeInactive: true } }),
  })
  const listQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'grr'],
    queryFn: () => listGrrFn({ data: {} }),
  })

  const [editing, setEditing] = useState<GrrFormState | null | 'new'>(null)
  const [prefillGrId, setPrefillGrId] = useState<string | undefined>(undefined)
  const [detailId, setDetailId] = useState<string | null>(null)

  useEffect(() => {
    if (!prefillGoodsReceiptId) return
    setPrefillGrId(prefillGoodsReceiptId)
    setEditing('new')
    onPrefillConsumed()
  }, [prefillGoodsReceiptId, onPrefillConsumed])

  const openRow = async (row: GrrListRowView) => {
    if (row.status === 'DRAFT') {
      const [detail, netStates] = await Promise.all([
        getGrrFn({ data: { id: row.id } }),
        listGrLineNetStatesFn({ data: { goodsReceiptId: row.goodsReceiptId } }),
      ])
      setPrefillGrId(undefined)
      setEditing(fromGrrDetail(detail, netStates))
      return
    }
    setDetailId(row.id)
  }

  const suppliers = suppliersQuery.data ?? []
  const dash = t('common.dash')
  const columns: readonly DataTableColumn<GrrListRowView>[] = [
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
    { id: 'grDocNo', header: t('admin.stock.gra.grRef'), cell: (r) => r.grDocNo },
    {
      id: 'supplier',
      header: t('admin.stock.gr.supplier'),
      cell: (r) => suppliers.find((s) => s.id === r.supplierId)?.name ?? dash,
    },
    {
      id: 'status',
      header: t('admin.stock.colStatus'),
      cell: (r) => <Chip status={stockDocStatusChip(r.status)} label={r.status} size="sm" />,
    },
  ]

  if (editing !== null) {
    return (
      <GrrForm
        initial={editing === 'new' ? null : editing}
        goodsReceiptId={editing === 'new' ? prefillGrId : undefined}
        canViewCost={canViewCost}
        onDone={() => {
          setEditing(null)
          setPrefillGrId(undefined)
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
          onClick={() => {
            setPrefillGrId(undefined)
            setEditing('new')
          }}
        >
          {t('admin.stock.grr.newAction')}
        </Button>
      </div>
      <DataTableCmp10<GrrListRowView>
        caption={t('admin.stock.tabPurchaseReturns')}
        columns={columns}
        rows={listQuery.data ?? []}
        getRowKey={(r) => r.id}
        loading={listQuery.isLoading}
        emptyTitle={t('admin.stock.emptyTitle')}
      />
      <GrrDetailPanel grrId={detailId} canViewCost={canViewCost} onClose={() => setDetailId(null)} />
    </div>
  )
}
