import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AuditPager } from '~/components/admin/audit/AuditPager'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { Button, Chip, DateInput, Dialog, Field, QTY_INPUT_INVALID, QtyInput, Select, useToast, type DataTableColumn } from '~/components/ui'
import { getStocktakeFn, listStocktakesPageFn, lookupStockBarcodeFn } from '~/functions/inventory/stock-read.fn'
import {
  createStocktakeFn,
  postStocktakeFn,
  saveStocktakeCountsFn,
} from '~/functions/inventory/stock-write.fn'
import { CancelDraftDialog } from './CancelDraftDialog'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { STOCK_DOC_PAGE_SIZE } from '~/lib/contracts/inventory'
import { formatBusinessDate, formatQtyText, type LocaleId } from '~/lib/kernel'
import { BarcodeScanInput } from './BarcodeScanInput'
import { StockDocFilters } from './StockDocFilters'
import type { StocktakeRow } from './stock-doc-types'
import {
  defaultStockDocFilter,
  formatOutletName,
  isStockDocFilterActive,
  stockDocStatusChip,
  stockDocStatusLabel,
  toStockDocListQuery,
  todayIso,
  unwrapAction,
  useFormIssues,
  useOutletOptions,
  useSkuOptions,
  useStockErrorToast,
  useStockInvalidate,
  type StockDocFilterState,
} from './stock-shared'

export function StocktakesTab() {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const translate = t as (k: string) => string
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()
  const [defaultRange] = useState(() => defaultStockDocFilter())
  const [filter, setFilter] = useState<StockDocFilterState>(defaultRange)
  const listQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'stocktakes', 'page', filter],
    queryFn: () => listStocktakesPageFn({ data: toStockDocListQuery(filter) }),
    placeholderData: (prev) => prev,
  })
  const rows = listQuery.data?.rows ?? []
  const total = listQuery.data?.total ?? 0
  const [outletId, setOutletId] = useState('')
  const [businessDate, setBusinessDate] = useState(todayIso())
  const [countId, setCountId] = useState<string | null>(null)

  const outletLabel = (id: string) => formatOutletName(outlets, id, t('admin.stock.otherOutlet'))

  const createMut = useMutation({
    mutationFn: async () => unwrapAction(await createStocktakeFn({ data: { outletId, businessDate, scope: 'ALL' } })),
    onSuccess: async (res) => {
      toast.show({ tone: 'success', message: t('admin.stock.stocktakeCreated', { docNo: res.docNo }) })
      await invalidate()
      setCountId(res.id)
    },
    onError: showStockError,
  })

  const [postId, setPostId] = useState<string | null>(null)
  const postMut = useMutation({
    mutationFn: async (id: string) => unwrapAction(await postStocktakeFn({ data: { id } })),
    onSuccess: async (res) => {
      setPostId(null)
      toast.show({ tone: 'success', message: t('admin.stock.stocktakePosted', { docNo: res.docNo }) })
      await invalidate()
    },
    onError: showStockError,
  })

  const columns: readonly DataTableColumn<StocktakeRow>[] = [
    { id: 'docNo', header: t('admin.stock.colDocNo'), cell: (r) => <span className="font-mono">{r.docNo}</span> },
    { id: 'outlet', header: t('admin.stock.colOutlet'), cell: (r) => outletLabel(r.outletId) },
    { id: 'date', header: t('admin.stock.colDate'), cell: (r) => formatBusinessDate(r.businessDate, locale) },
    {
      id: 'status',
      header: t('admin.stock.colStatus'),
      cell: (r) => (
        <div className="flex flex-col items-start gap-1">
          <Chip status={stockDocStatusChip(r.status)} label={stockDocStatusLabel(translate, r.status)} size="sm" />
          {r.status === 'CANCELED' && r.cancelReason ? (
            <span className="text-caption text-ink-soft">
              {t('admin.stock.cancel.reasonShown', { reason: r.cancelReason })}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      id: 'actions',
      header: '',
      cell: (r) =>
        r.status === 'DRAFT' ? (
          <span className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => setCountId(r.id)}>
              {t('admin.stock.countAction')}
            </Button>
            <Button variant="primary" size="sm" onClick={() => setPostId(r.id)}>
              {t('admin.stock.postStocktakeAction')}
            </Button>
          </span>
        ) : r.status === 'CANCELED' ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setOutletId(r.outletId)
              setBusinessDate(todayIso())
              document.getElementById('sto-outlet')?.focus()
            }}
          >
            {t('admin.stock.copy.button')}
          </Button>
        ) : null,
    },
  ]

  const createForm = useFormIssues<'outlet'>(outletId ? [] : [{ field: 'outlet', focusId: 'sto-outlet' }])

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="sto-form-title" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4">
        <h2 id="sto-form-title" className="text-h3 font-semibold text-ink">{t('admin.stock.stocktakeFormTitle')}</h2>
        <p className="text-body-sm text-ink-muted">{t('admin.stock.stocktakeHelp')}</p>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 md:items-end">
          <Field
            label={t('admin.stock.colOutlet')}
            htmlFor="sto-outlet"
            error={createForm.has('outlet') ? t('validation.selectRequired', { field: t('admin.stock.colOutlet') }) : undefined}
          >
            <Select id="sto-outlet" size="md" invalid={createForm.has('outlet')} options={[{ value: '', label: t('admin.stock.chooseOutlet') }, ...outlets.map((o) => ({ value: o.id, label: o.name || o.code }))]} value={outletId} onValueChange={setOutletId} />
          </Field>
          <Field label={t('admin.stock.colDate')} htmlFor="sto-date">
            <DateInput id="sto-date" className="w-full" value={businessDate} onChange={setBusinessDate} />
          </Field>
          <div className="flex items-end">
            <Button variant="primary" size="md" loading={createMut.isPending} onClick={() => createForm.guard() && createMut.mutate()}>
              {t('admin.stock.createStocktakeAction')}
            </Button>
          </div>
        </div>
      </section>

      <StockDocFilters
        idPrefix="sto"
        value={filter}
        onChange={setFilter}
        statuses={['DRAFT', 'POSTED', 'CANCELED']}
        showSupplier={false}
      />

      <DataTableCmp10
        caption={t('admin.stock.stocktakeListCaption')}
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

      {countId ? <CountDialog stocktakeId={countId} onClose={() => setCountId(null)} /> : null}

      <Dialog
        open={postId !== null}
        onOpenChange={(open) => !open && setPostId(null)}
        title={t('admin.stock.postStocktakeTitle')}
        description={t('admin.stock.postStocktakeDescription')}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="md" onClick={() => setPostId(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" size="md" loading={postMut.isPending} onClick={() => postId && postMut.mutate(postId)}>
              {t('admin.stock.postStocktakeConfirm')}
            </Button>
          </div>
        }
      >
        <span />
      </Dialog>
    </div>
  )
}

function CountDialog({ stocktakeId, onClose }: { stocktakeId: string; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const skus = useSkuOptions()
  const detailQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'stocktake', stocktakeId],
    queryFn: () => getStocktakeFn({ data: { id: stocktakeId } }),
  })
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [cancelOpen, setCancelOpen] = useState(false)

  const saveMut = useMutation({
    mutationFn: async () => {
      const d = detailQuery.data!
      const entries = d.lines
        .filter((l) => (counts[l.lineId] ?? '').trim() !== '')
        .map((l) => ({ lineId: l.lineId, countedQty: counts[l.lineId]!.trim() }))
      return unwrapAction(await saveStocktakeCountsFn({ data: { id: d.id, counts: entries } }))
    },
    onSuccess: async () => {
      toast.show({ tone: 'success', message: t('admin.stock.countsSaved') })
      await invalidate()
      await detailQuery.refetch()
    },
    onError: showStockError,
  })

  const d = detailQuery.data
  const badLine = (d?.lines ?? []).find((l) => counts[l.lineId] === QTY_INPUT_INVALID)
  const countForm = useFormIssues<'qty'>(badLine ? [{ field: 'qty', focusId: `cnt-${badLine.lineId}` }] : [])

  const handleScan = async (barcode: string): Promise<string | null> => {
    const match = await lookupStockBarcodeFn({ data: { barcode, ...(d ? { outletId: d.outletId } : {}) } })
    if (!match) return t('admin.stock.scanUnknown')
    const line = (d?.lines ?? []).find((l) => l.skuId === match.skuId)
    if (!line) return t('admin.stock.scanNotInStocktake')
    const input = document.getElementById(`cnt-${line.lineId}`) as HTMLInputElement | null
    input?.focus()
    input?.select()
    input?.scrollIntoView?.({ block: 'center' })
    return null
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('admin.stock.countTitle')}
      description={d ? d.docNo : undefined}
      size="lg"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          {d?.status === 'DRAFT' ? (
            <Button variant="secondary" size="md" onClick={() => setCancelOpen(true)}>
              {t('admin.stock.cancel.button')}
            </Button>
          ) : null}
          <Button variant="secondary" size="md" onClick={onClose}>
            {t('common.close')}
          </Button>
          <Button variant="primary" size="md" disabled={!d} loading={saveMut.isPending} onClick={() => countForm.guard() && saveMut.mutate()}>
            {t('admin.stock.saveCountsAction')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <BarcodeScanInput id="cnt-scan" onScan={handleScan} />
        <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
        {(d?.lines ?? []).map((l) => {
          const sku = skus.find((s) => s.skuId === l.skuId)
          return (
            <Field key={l.lineId} label={`${sku?.skuCode ?? l.skuId} — ${t('admin.stock.snapshotQty', { qty: formatQtyText(l.snapshotQty, locale) })}`} htmlFor={`cnt-${l.lineId}`}>
              <QtyInput
                id={`cnt-${l.lineId}`}
                value={counts[l.lineId] ?? l.countedQty ?? ''}
                onChange={(next) => setCounts((cur) => ({ ...cur, [l.lineId]: next }))}
              />
            </Field>
          )
        })}
        </div>
      </div>
      {d && cancelOpen ? (
        <CancelDraftDialog
          open={cancelOpen}
          kind="STOCKTAKE"
          id={d.id}
          docNo={d.docNo}
          onClose={() => setCancelOpen(false)}
          onCanceled={() => {
            setCancelOpen(false)
            onClose()
          }}
        />
      ) : null}
    </Dialog>
  )
}
