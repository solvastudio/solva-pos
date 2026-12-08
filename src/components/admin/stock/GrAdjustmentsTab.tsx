import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { Button, Chip, Plus, type DataTableColumn } from '~/components/ui'
import { getGraFn, listGraFn, listGrLineNetStatesFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { formatMoney, toMoney, type LocaleId } from '~/lib/kernel'
import { fromGraDetail, type GraFormState } from './gra-form-state'
import { GraDetailPanel } from './GraDetailPanel'
import { GraForm } from './GraForm'
import type { GraListRowView } from './stock-doc-types'
import { formatOutletName, stockDocStatusChip, useOutletOptions, useStockInvalidate } from './stock-shared'

export interface GrAdjustmentsTabProps {
  canViewCost: boolean
  prefillGoodsReceiptId: string | null
  onPrefillConsumed: () => void
}

function formatSigned(n: number, locale: LocaleId): string {
  const formatted = formatMoney(toMoney(n), locale)
  return n > 0 ? `+${formatted}` : formatted
}

export function GrAdjustmentsTab({
  canViewCost,
  prefillGoodsReceiptId,
  onPrefillConsumed,
}: GrAdjustmentsTabProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const { slug } = useCurrentTenant()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()

  const listQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'gra'],
    queryFn: () => listGraFn({ data: {} }),
  })

  const [editing, setEditing] = useState<GraFormState | null | 'new'>(null)
  const [prefillGrId, setPrefillGrId] = useState<string | undefined>(undefined)
  const [detailId, setDetailId] = useState<string | null>(null)

  useEffect(() => {
    if (!prefillGoodsReceiptId) return
    setPrefillGrId(prefillGoodsReceiptId)
    setEditing('new')
    onPrefillConsumed()
  }, [prefillGoodsReceiptId, onPrefillConsumed])

  const openRow = async (row: GraListRowView) => {
    if (row.status === 'DRAFT') {
      const [detail, netStates] = await Promise.all([
        getGraFn({ data: { id: row.id } }),
        listGrLineNetStatesFn({ data: { goodsReceiptId: row.goodsReceiptId } }),
      ])
      setPrefillGrId(undefined)
      setEditing(fromGraDetail(detail, netStates))
      return
    }
    setDetailId(row.id)
  }

  const dash = t('common.dash')
  const columns: readonly DataTableColumn<GraListRowView>[] = [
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
      id: 'reason',
      header: t('admin.stock.gra.reasonLabel'),
      cell: (r) => t(`admin.stock.gra.reason.${r.reason}`),
    },
    ...(canViewCost
      ? [
          {
            id: 'costDelta',
            header: t('admin.stock.gra.colTotalCostDelta'),
            align: 'right' as const,
            numeric: true,
            cell: (r: GraListRowView) => (
              <span className="font-mono tabular-nums">
                {r.totalCostDelta !== null ? formatSigned(r.totalCostDelta, locale) : dash}
              </span>
            ),
          },
        ]
      : []),
    {
      id: 'status',
      header: t('admin.stock.colStatus'),
      cell: (r) => <Chip status={stockDocStatusChip(r.status)} label={r.status} size="sm" />,
    },
  ]

  if (editing !== null) {
    return (
      <GraForm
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
          {t('admin.stock.gra.newAction')}
        </Button>
      </div>
      <DataTableCmp10<GraListRowView>
        caption={t('admin.stock.tabGrAdjustments')}
        columns={columns}
        rows={listQuery.data ?? []}
        getRowKey={(r) => r.id}
        loading={listQuery.isLoading}
        emptyTitle={t('admin.stock.emptyTitle')}
      />
      <GraDetailPanel graId={detailId} canViewCost={canViewCost} onClose={() => setDetailId(null)} />
    </div>
  )
}
