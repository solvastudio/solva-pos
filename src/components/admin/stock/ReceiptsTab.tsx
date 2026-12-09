import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AuditPager } from '~/components/admin/audit/AuditPager'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { Button, Chip, Plus, useToast, type DataTableColumn } from '~/components/ui'
import { getGrFn, listGrPageFn, listSuppliersFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { STOCK_DOC_PAGE_SIZE } from '~/lib/contracts/inventory'
import { formatBusinessDate, formatMoney, toMoney, type LocaleId } from '~/lib/kernel'
import { copyGrToDraft, fromGrDetail, type GrDetailLike, type GrFormState } from './gr-form-state'
import { GrDetailPanel } from './GrDetailPanel'
import { GrForm } from './GrForm'
import { StockDocFilters } from './StockDocFilters'
import type { GrRow } from './stock-doc-types'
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

export interface ReceiptsTabProps {
  canViewCost?: boolean
  canCostAdjust?: boolean
}

export function ReceiptsTab({ canViewCost = false, canCostAdjust = false }: ReceiptsTabProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const translate = t as (k: string) => string
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()
  const skus = useSkuOptions({ stockableOnly: true })
  const suppliersQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'suppliers', true],
    queryFn: () => listSuppliersFn({ data: { includeInactive: true } }),
  })
  const [defaultRange] = useState(() => defaultStockDocFilter())
  const [filter, setFilter] = useState<StockDocFilterState>(defaultRange)
  const listQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'gr', 'page', filter],
    queryFn: () => listGrPageFn({ data: toStockDocListQuery(filter) }),
    placeholderData: (prev) => prev,
  })
  const rows = listQuery.data?.rows ?? []
  const total = listQuery.data?.total ?? 0

  const [editing, setEditing] = useState<GrFormState | null | undefined>(undefined)
  const [editingDocNo, setEditingDocNo] = useState<string | null>(null)
  const [supplierCleared, setSupplierCleared] = useState(false)
  const [detailId, setDetailId] = useState<string | null>(null)

  const suppliers = suppliersQuery.data ?? []
  const outletLabel = (id: string) => formatOutletName(outlets, id, t('admin.stock.otherOutlet'))
  const supplierLabel = (id: string) => suppliers.find((s) => s.id === id)?.name ?? t('common.dash')

  const openRow = async (row: GrRow) => {
    if (row.status === 'DRAFT') {
      const detail = await getGrFn({ data: { id: row.id } })
      setSupplierCleared(false)
      setEditingDocNo(row.docNo)
      setEditing(fromGrDetail(detail))
      return
    }
    setDetailId(row.id)
  }

  const handleCopy = (d: GrDetailLike) => {
    const res = copyGrToDraft(d, {
      activeSkuIds: new Set(skus.map((s) => s.skuId)),
      activeSupplierIds: new Set(suppliers.filter((s) => s.active).map((s) => s.id)),
    })
    setDetailId(null)
    setEditingDocNo(null)
    setSupplierCleared(res.supplierCleared)
    setEditing(res.state)
    if (res.skippedLines > 0) {
      toast.show({ tone: 'info', message: t('admin.stock.copy.skippedLines', { count: res.skippedLines }) })
    }
  }

  const columns: readonly DataTableColumn<GrRow>[] = [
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
    { id: 'outlet', header: t('admin.stock.colOutlet'), cell: (r) => outletLabel(r.outletId) },
    { id: 'supplier', header: t('admin.stock.gr.supplier'), cell: (r) => supplierLabel(r.supplierId) },
    {
      id: 'invoice',
      header: t('admin.stock.gr.invoiceNo'),
      cell: (r) => r.supplierRef ?? t('admin.stock.gr.noInvoiceShort'),
    },
    {
      id: 'total',
      header: t('admin.stock.gr.colInvoiceTotal'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="font-mono tabular-nums">{formatMoney(toMoney(r.invoiceTotal), locale)}</span>,
    },
    {
      id: 'status',
      header: t('admin.stock.colStatus'),
      cell: (r) => <Chip status={stockDocStatusChip(r.status)} label={stockDocStatusLabel(translate, r.status)} size="sm" />,
    },
  ]

  if (editing !== undefined) {
    return (
      <GrForm
        initial={editing}
        draftDocNo={editingDocNo}
        copyNotice={supplierCleared ? 'supplierCleared' : null}
        canViewCost={canViewCost}
        onDone={() => {
          setEditing(undefined)
          setEditingDocNo(null)
          setSupplierCleared(false)
          void invalidate()
        }}
      />
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-body-sm text-ink-soft">{t('admin.stock.grListCaption')}</p>
        <Button
          variant="primary"
          size="md"
          leadingIcon={<Plus className="size-4" aria-hidden="true" />}
          onClick={() => {
            setSupplierCleared(false)
            setEditingDocNo(null)
            setEditing(null)
          }}
        >
          {t('admin.stock.gr.newAction')}
        </Button>
      </div>

      <StockDocFilters
        idPrefix="gr"
        value={filter}
        onChange={setFilter}
        statuses={['DRAFT', 'POSTED', 'CANCELED']}
        showSupplier
        suppliers={suppliers}
      />

      <DataTableCmp10
        caption={t('admin.stock.grListCaption')}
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

      <GrDetailPanel
        grId={detailId}
        canViewCost={canViewCost}
        canCostAdjust={canCostAdjust}
        onCopy={handleCopy}
        onClose={() => setDetailId(null)}
      />
    </div>
  )
}
