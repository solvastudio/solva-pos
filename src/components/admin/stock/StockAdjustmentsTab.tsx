import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AuditPager } from '~/components/admin/audit/AuditPager'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { Button, Chip, Plus, useToast, type DataTableColumn } from '~/components/ui'
import { getAdjFn, listAdjPageFn } from '~/functions/inventory/stock-read.fn'
import { previewMenuWasteFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { STOCK_DOC_PAGE_SIZE } from '~/lib/contracts/inventory'
import { formatBusinessDate, type LocaleId } from '~/lib/kernel'
import type { BusinessType } from '~/modules/identity/shared'
import { addMenuLines, copyAdjToDraft, fromAdjDetail, type AdjFormState } from './adj-form-state'
import { AdjDetailPanel } from './AdjDetailPanel'
import { AdjForm } from './AdjForm'
import { StockDocFilters } from './StockDocFilters'
import type { AdjDetailView, AdjListRowView } from './stock-doc-types'
import {
  defaultStockDocFilter,
  formatOutletName,
  isStockDocFilterActive,
  stockDocStatusChip,
  stockDocStatusLabel,
  toStockDocListQuery,
  useOutletOptions,
  useSkuOptions,
  useStockInvalidate,
  type StockDocFilterState,
} from './stock-shared'

export interface StockAdjustmentsTabProps {
  canViewCost: boolean
  businessType: BusinessType
}

export function StockAdjustmentsTab({ canViewCost, businessType }: StockAdjustmentsTabProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const translate = t as (k: string) => string
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()
  const skus = useSkuOptions()

  const [defaultRange] = useState(() => defaultStockDocFilter())
  const [filter, setFilter] = useState<StockDocFilterState>(defaultRange)
  const listQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'adj', 'page', filter],
    queryFn: () => listAdjPageFn({ data: toStockDocListQuery(filter) }),
    placeholderData: (prev) => prev,
  })
  const rows = listQuery.data?.rows ?? []
  const total = listQuery.data?.total ?? 0

  const [editing, setEditing] = useState<AdjFormState | null | 'new'>(null)
  const [editingDocNo, setEditingDocNo] = useState<string | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)

  const openRow = async (row: AdjListRowView) => {
    if (row.status === 'DRAFT') {
      const detail = await getAdjFn({ data: { id: row.id } })
      setEditingDocNo(row.docNo)
      setEditing(fromAdjDetail(detail))
      return
    }
    setDetailId(row.id)
  }

  const handleCopy = async (d: AdjDetailView) => {
    const activeSkuIds = new Set(skus.map((s) => s.skuId))
    const res = copyAdjToDraft(d, activeSkuIds)
    let skipped = res.skippedLines
    let nextState = res.state
    for (const g of res.menuGroups) {
      if (!activeSkuIds.has(g.menuSkuId)) {
        skipped += 1
        continue
      }
      const mRes = await previewMenuWasteFn({ data: { menuSkuId: g.menuSkuId, portions: g.portions } })
      if (!mRes.ok) {
        skipped += 1
        continue
      }
      nextState = addMenuLines(nextState, g.menuSkuId, g.portions, mRes.data)
    }
    setDetailId(null)
    setEditingDocNo(null)
    setEditing(nextState)
    if (skipped > 0) {
      toast.show({ tone: 'info', message: t('admin.stock.copy.skippedLines', { count: skipped }) })
    }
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
    { id: 'date', header: t('admin.stock.colDate'), cell: (r) => formatBusinessDate(r.businessDate, locale) },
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
      cell: (r) => <Chip status={stockDocStatusChip(r.status)} label={stockDocStatusLabel(translate, r.status)} size="sm" />,
    },
  ]

  if (editing !== null) {
    return (
      <AdjForm
        initial={editing === 'new' ? null : editing}
        draftDocNo={editing === 'new' ? null : editingDocNo}
        canViewCost={canViewCost}
        businessType={businessType}
        onDone={() => {
          setEditing(null)
          setEditingDocNo(null)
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
            setEditingDocNo(null)
            setEditing('new')
          }}
        >
          {t('admin.stock.adj.newAction')}
        </Button>
      </div>
      <StockDocFilters
        idPrefix="adj"
        value={filter}
        onChange={setFilter}
        statuses={['DRAFT', 'POSTED', 'CANCELED']}
        showSupplier={false}
      />
      <DataTableCmp10<AdjListRowView>
        caption={t('admin.stock.tabStockAdjustments')}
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
      <AdjDetailPanel
        adjId={detailId}
        canViewCost={canViewCost}
        onCopy={(d) => void handleCopy(d)}
        onClose={() => setDetailId(null)}
      />
    </div>
  )
}
