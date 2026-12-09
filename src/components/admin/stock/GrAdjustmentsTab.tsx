import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AuditPager } from '~/components/admin/audit/AuditPager'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { Button, Chip, Plus, type DataTableColumn } from '~/components/ui'
import { getGraFn, listGraPageFn, listGrLineNetStatesFn, listSuppliersFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { STOCK_DOC_PAGE_SIZE } from '~/lib/contracts/inventory'
import { formatBusinessDate, formatMoney, toMoney, type LocaleId } from '~/lib/kernel'
import { copyGraToDraft, fromGraDetail, type GraFormState } from './gra-form-state'
import { GraDetailPanel } from './GraDetailPanel'
import { GraForm } from './GraForm'
import { StockDocFilters } from './StockDocFilters'
import type { GraDetailView, GraListRowView } from './stock-doc-types'
import {
  defaultStockDocFilter,
  formatOutletName,
  isStockDocFilterActive,
  stockDocStatusChip,
  stockDocStatusLabel,
  toStockDocListQuery,
  useOutletOptions,
  useStockInvalidate,
  type StockDocFilterState,
} from './stock-shared'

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
  const translate = t as (k: string) => string
  const { slug } = useCurrentTenant()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()

  const [defaultRange] = useState(() => defaultStockDocFilter())
  const [filter, setFilter] = useState<StockDocFilterState>(defaultRange)
  const suppliersQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'suppliers', true],
    queryFn: () => listSuppliersFn({ data: { includeInactive: true } }),
  })
  const listQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'gra', 'page', filter],
    queryFn: () => listGraPageFn({ data: toStockDocListQuery(filter) }),
    placeholderData: (prev) => prev,
  })
  const rows = listQuery.data?.rows ?? []
  const total = listQuery.data?.total ?? 0

  const [editing, setEditing] = useState<GraFormState | null | 'new'>(null)
  const [editingDocNo, setEditingDocNo] = useState<string | null>(null)
  const [prefillGrId, setPrefillGrId] = useState<string | undefined>(undefined)
  const [detailId, setDetailId] = useState<string | null>(null)

  useEffect(() => {
    if (!prefillGoodsReceiptId) return
    setPrefillGrId(prefillGoodsReceiptId)
    setEditingDocNo(null)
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
      setEditingDocNo(row.docNo)
      setEditing(fromGraDetail(detail, netStates))
      return
    }
    setDetailId(row.id)
  }

  const handleCopy = async (d: GraDetailView) => {
    const netStates = await listGrLineNetStatesFn({ data: { goodsReceiptId: d.goodsReceiptId } })
    const res = copyGraToDraft(d, netStates)
    setDetailId(null)
    setPrefillGrId(undefined)
    setEditingDocNo(null)
    setEditing(res.state)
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
    { id: 'date', header: t('admin.stock.colDate'), cell: (r) => formatBusinessDate(r.businessDate, locale) },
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
      cell: (r) => <Chip status={stockDocStatusChip(r.status)} label={stockDocStatusLabel(translate, r.status)} size="sm" />,
    },
  ]

  if (editing !== null) {
    return (
      <GraForm
        initial={editing === 'new' ? null : editing}
        draftDocNo={editing === 'new' ? null : editingDocNo}
        goodsReceiptId={editing === 'new' ? prefillGrId : undefined}
        canViewCost={canViewCost}
        onDone={() => {
          setEditing(null)
          setEditingDocNo(null)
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
            setEditingDocNo(null)
            setEditing('new')
          }}
        >
          {t('admin.stock.gra.newAction')}
        </Button>
      </div>
      <StockDocFilters
        idPrefix="gra"
        value={filter}
        onChange={setFilter}
        statuses={['DRAFT', 'POSTED', 'CANCELED']}
        showSupplier
        suppliers={suppliersQuery.data ?? []}
      />
      <DataTableCmp10<GraListRowView>
        caption={t('admin.stock.tabGrAdjustments')}
        columns={columns}
        rows={rows}
        getRowKey={(r) => r.id}
        loading={listQuery.isLoading}
        emptyTitle={isStockDocFilterActive(filter, defaultRange) ? t('admin.stock.filter.empty') : t('admin.stock.emptyTitle')}
        footer={
          <AuditPager
            from={total === 0 ? 0 : (filter.page - 1) * STOCK_DOC_PAGE_SIZE + 1}
            to={(filter.page - 1) * STOCK_DOC_PAGE_SIZE + rows.length}
            total={total}
            page={filter.page}
            totalPages={Math.max(1, Math.ceil(total / STOCK_DOC_PAGE_SIZE))}
            canPrev={filter.page > 1}
            canNext={filter.page * STOCK_DOC_PAGE_SIZE < total}
            onPrev={() => setFilter((f) => ({ ...f, page: f.page - 1 }))}
            onNext={() => setFilter((f) => ({ ...f, page: f.page + 1 }))}
          />
        }
      />
      <GraDetailPanel
        graId={detailId}
        canViewCost={canViewCost}
        onCopy={(d) => void handleCopy(d)}
        onClose={() => setDetailId(null)}
      />
    </div>
  )
}
