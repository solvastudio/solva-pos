import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AuditPager } from '~/components/admin/audit/AuditPager'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { Button, Chip, DateInput, Dialog, Field, Input, QTY_INPUT_INVALID, QtyInput, Select, useToast, type DataTableColumn } from '~/components/ui'
import { getTransferFn, listTransfersPageFn, lookupStockBarcodeFn } from '~/functions/inventory/stock-read.fn'
import { receiveTransferFn, saveTransferDraftFn, sendTransferFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { STOCK_DOC_PAGE_SIZE } from '~/lib/contracts/inventory'
import { formatBusinessDate, formatQtyText, type LocaleId } from '~/lib/kernel'
import { BarcodeScanInput } from './BarcodeScanInput'
import { CancelDraftDialog } from './CancelDraftDialog'
import { StockDocFilters } from './StockDocFilters'
import type { TransferRow } from './stock-doc-types'
import {
  addOneScanQty,
  defaultStockDocFilter,
  isStockDocFilterActive,
  scanMatchesUnit,
  formatOutletName,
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
  useTransferDestinations,
  type FormIssue,
  type StockDocFilterState,
} from './stock-shared'

export function TransfersTab() {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const translate = t as (k: string) => string
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()
  const destinations = useTransferDestinations()
  const skus = useSkuOptions({ stockableOnly: true })
  const [defaultRange] = useState(() => defaultStockDocFilter())
  const [filter, setFilter] = useState<StockDocFilterState>(defaultRange)
  const listQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'transfers', 'page', filter],
    queryFn: () => listTransfersPageFn({ data: toStockDocListQuery(filter) }),
    placeholderData: (prev) => prev,
  })
  const rows = listQuery.data?.rows ?? []
  const total = listQuery.data?.total ?? 0

  const [fromId, setFromId] = useState('')
  const [toId, setToId] = useState('')
  const [draftId, setDraftId] = useState<string | null>(null)
  const [businessDate, setBusinessDate] = useState(todayIso())
  const [skuId, setSkuId] = useState('')
  const [uom, setUom] = useState<{ id: string; code: string } | null>(null)
  const [qty, setQty] = useState('')
  const [draftDialogId, setDraftDialogId] = useState<string | null>(null)
  const [receiveId, setReceiveId] = useState<string | null>(null)

  const fromLegalEntityId = destinations.find((d) => d.id === fromId)?.legalEntityId
  const validDestinations = destinations.filter((d) => d.id !== fromId && d.legalEntityId === fromLegalEntityId)

  const handleFromChange = (nextFromId: string) => {
    setFromId(nextFromId)
    setDraftId(null)
    const nextEntity = destinations.find((d) => d.id === nextFromId)?.legalEntityId
    if (!destinations.some((d) => d.id === toId && d.id !== nextFromId && d.legalEntityId === nextEntity)) {
      setToId('')
    }
  }

  const outletLabel = (id: string) =>
    formatOutletName([...destinations, ...outlets], id, t('admin.stock.otherOutlet'))

  const handleCopy = async (id: string) => {
    const d = await getTransferFn({ data: { id } })
    if (d.lines.length !== 1) {
      toast.show({ tone: 'info', message: t('admin.stock.copy.multiLineTransfer') })
      return
    }
    const line = d.lines[0]!
    setDraftId(null)
    setFromId(d.fromOutletId)
    setToId(d.toOutletId)
    setBusinessDate(todayIso())
    if (skus.some((s) => s.skuId === line.skuId)) {
      setSkuId(line.skuId)
      setUom({ id: line.uomId, code: line.uomCode })
      setQty(line.qtyInput)
    } else {
      setSkuId('')
      setUom(null)
      setQty('')
      toast.show({ tone: 'info', message: t('admin.stock.copy.skippedLines', { count: 1 }) })
    }
    document.getElementById('tr-from')?.focus()
  }

  const handleScan = async (barcode: string): Promise<string | null> => {
    const match = await lookupStockBarcodeFn({ data: { barcode, ...(fromId ? { outletId: fromId } : {}) } })
    if (!match) return t('admin.stock.scanUnknown')
    if (!skus.some((s) => s.skuId === match.skuId)) return t('admin.stock.scanNotInList')
    if (skuId === match.skuId && scanMatchesUnit(uom?.id ?? '', match)) {
      const nextQty = addOneScanQty(qty)
      if (!nextQty) return t('admin.stock.scanQtyInvalid')
      setQty(nextQty)
      setUom({ id: match.uomId, code: match.uomCode })
      return null
    }
    setSkuId(match.skuId)
    setUom({ id: match.uomId, code: match.uomCode })
    setQty('1')
    return null
  }

  const saveDraft = async () => {
    const sku = skus.find((s) => s.skuId === skuId)!
    const draft = unwrapAction(
      await saveTransferDraftFn({
        data: {
          ...(draftId ? { id: draftId } : {}),
          fromOutletId: fromId,
          toOutletId: toId,
          businessDate,
          lines: [{ skuId, uomId: uom?.id ?? sku.baseUomId, qtyInput: qty.trim() }],
        },
      }),
    )
    setDraftId(draft.id)
    return draft
  }

  const saveMut = useMutation({
    mutationFn: saveDraft,
    onSuccess: async (res) => {
      toast.show({ tone: 'success', message: t('admin.stock.gr.draftSaved', { docNo: res.docNo }) })
      await invalidate()
    },
    onError: showStockError,
  })

  const sendMut = useMutation({
    mutationFn: async () => {
      // Pending edits are saved into the same draft before sending.
      const draft = await saveDraft()
      return unwrapAction(await sendTransferFn({ data: { id: draft.id } }))
    },
    onSuccess: async (res) => {
      toast.show({ tone: 'success', message: t('admin.stock.transferSent', { docNo: res.docNo }) })
      setDraftId(null)
      setQty('')
      setUom(null)
      await invalidate()
    },
    onError: showStockError,
  })

  const columns: readonly DataTableColumn<TransferRow>[] = [
    { id: 'docNo', header: t('admin.stock.colDocNo'), cell: (r) => <span className="font-mono">{r.docNo}</span> },
    { id: 'route', header: t('admin.stock.colRoute'), cell: (r) => `${outletLabel(r.fromOutletId)} → ${outletLabel(r.toOutletId)}` },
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
      // Receiving needs access to the destination outlet; copying needs access to the source outlet.
      cell: (r) => {
        const canOpenDraft = r.status === 'DRAFT' && outlets.some((o) => o.id === r.fromOutletId)
        const canReceive = r.status === 'SENT' && outlets.some((o) => o.id === r.toOutletId)
        const canCopy =
          (r.status === 'SENT' || r.status === 'RECEIVED' || r.status === 'CANCELED') &&
          outlets.some((o) => o.id === r.fromOutletId)
        if (!canOpenDraft && !canReceive && !canCopy) return null
        return (
          <span className="flex flex-wrap gap-2">
            {canOpenDraft ? (
              <Button variant="secondary" size="sm" onClick={() => setDraftDialogId(r.id)}>
                {t('admin.stock.openDraft')}
              </Button>
            ) : null}
            {canReceive ? (
              <Button variant="secondary" size="sm" onClick={() => setReceiveId(r.id)}>
                {t('admin.stock.receiveAction')}
              </Button>
            ) : null}
            {canCopy ? (
              <Button variant="secondary" size="sm" onClick={() => void handleCopy(r.id)}>
                {t('admin.stock.copy.button')}
              </Button>
            ) : null}
          </span>
        )
      },
    },
  ]

  const sendIssues: FormIssue<'from' | 'to' | 'sku' | 'qty'>[] = []
  if (!fromId) sendIssues.push({ field: 'from', focusId: 'tr-from' })
  if (!toId || toId === fromId) sendIssues.push({ field: 'to', focusId: 'tr-to' })
  if (!skuId) sendIssues.push({ field: 'sku', focusId: 'tr-sku' })
  if (qty.trim() === '' || qty === QTY_INPUT_INVALID) sendIssues.push({ field: 'qty', focusId: 'tr-qty' })
  const sendForm = useFormIssues(sendIssues)
  const selectError = (field: 'from' | 'to' | 'sku', label: string) =>
    sendForm.has(field) ? t('validation.selectRequired', { field: label }) : undefined

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="tr-form-title" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4">
        <h2 id="tr-form-title" className="text-h3 font-semibold text-ink">{t('admin.stock.transferFormTitle')}</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          <Field label={t('admin.stock.colFrom')} htmlFor="tr-from" error={selectError('from', t('admin.stock.colFrom'))}>
            <Select id="tr-from" size="md" invalid={sendForm.has('from')} options={[{ value: '', label: t('admin.stock.chooseOutlet') }, ...outlets.map((o) => ({ value: o.id, label: o.name || o.code }))]} value={fromId} onValueChange={handleFromChange} />
          </Field>
          <Field label={t('admin.stock.colTo')} htmlFor="tr-to" error={selectError('to', t('admin.stock.colTo'))}>
            <Select id="tr-to" size="md" invalid={sendForm.has('to')} options={[{ value: '', label: t('admin.stock.chooseOutlet') }, ...validDestinations.map((o) => ({ value: o.id, label: o.name || o.code }))]} value={toId} onValueChange={setToId} />
          </Field>
          <Field label={t('admin.stock.colDate')} htmlFor="tr-date">
            <DateInput id="tr-date" className="w-full" value={businessDate} onChange={setBusinessDate} />
          </Field>
          <Field label={t('admin.stock.colItem')} htmlFor="tr-sku" error={selectError('sku', t('admin.stock.colItem'))}>
            <Select id="tr-sku" size="md" invalid={sendForm.has('sku')} options={[{ value: '', label: t('admin.stock.chooseItem') }, ...skus.map((s) => ({ value: s.skuId, label: `${s.skuCode} — ${s.productName}` }))]} value={skuId} onValueChange={(v) => { setSkuId(v); setUom(null) }} />
          </Field>
        </div>
        <BarcodeScanInput id="tr-scan" onScan={handleScan} />
        {uom ? <p className="text-caption text-ink-muted">{t('admin.stock.lineUnit', { uom: uom.code })}</p> : null}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Field
            label={t('admin.stock.colQty')}
            htmlFor="tr-qty"
            className="max-w-xs"
            error={sendForm.has('qty') && qty.trim() === '' ? t('validation.fieldRequired', { field: t('admin.stock.colQty') }) : undefined}
          >
            <QtyInput id="tr-qty" invalid={sendForm.has('qty')} value={qty} onChange={setQty} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="md"
              loading={saveMut.isPending}
              onClick={() => sendForm.guard() && saveMut.mutate()}
            >
              {t('admin.stock.gr.saveDraft')}
            </Button>
            {/* A new transfer is saved as a draft before it can be sent (DESIGN SCR-A06). */}
            {draftId ? (
              <Button
                variant="primary"
                size="md"
                loading={sendMut.isPending}
                onClick={() => sendForm.guard() && sendMut.mutate()}
              >
                {t('admin.stock.sendTransferAction')}
              </Button>
            ) : null}
          </div>
        </div>
      </section>

      <StockDocFilters
        idPrefix="trf"
        value={filter}
        onChange={setFilter}
        statuses={['DRAFT', 'SENT', 'RECEIVED', 'CANCELED']}
        showSupplier={false}
      />

      <DataTableCmp10
        caption={t('admin.stock.transferListCaption')}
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

      {draftDialogId ? (
        <TransferDraftDialog
          transferId={draftDialogId}
          outletLabel={outletLabel}
          onClose={() => setDraftDialogId(null)}
          onFinished={(id) => {
            // The form must not keep saving into a draft that was sent or canceled from the list.
            if (id === draftId) setDraftId(null)
          }}
        />
      ) : null}
      {receiveId ? <ReceiveTransferDialog transferId={receiveId} onClose={() => setReceiveId(null)} /> : null}
    </div>
  )
}

function TransferDraftDialog({
  transferId,
  outletLabel,
  onClose,
  onFinished,
}: {
  transferId: string
  outletLabel: (id: string) => string
  onClose: () => void
  /** Called after the draft was sent or canceled. */
  onFinished: (transferId: string) => void
}) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const skus = useSkuOptions({ stockableOnly: true })
  const [cancelOpen, setCancelOpen] = useState(false)

  const detailQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'transfer', transferId],
    queryFn: () => getTransferFn({ data: { id: transferId } }),
  })

  const sendMut = useMutation({
    mutationFn: async () => unwrapAction(await sendTransferFn({ data: { id: transferId } })),
    onSuccess: async (res) => {
      toast.show({ tone: 'success', message: t('admin.stock.transferSent', { docNo: res.docNo }) })
      await invalidate()
      onFinished(transferId)
      onClose()
    },
    onError: showStockError,
  })

  const d = detailQuery.data
  const skuLabel = (skuId: string) => {
    const sku = skus.find((s) => s.skuId === skuId)
    return sku ? `${sku.skuCode} — ${sku.productName}` : skuId
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={d ? d.docNo : t('common.loading')}
      description={d ? `${outletLabel(d.fromOutletId)} → ${outletLabel(d.toOutletId)}` : undefined}
      size="md"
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
          <Button
            variant="primary"
            size="md"
            disabled={!d || d.status !== 'DRAFT'}
            loading={sendMut.isPending}
            onClick={() => sendMut.mutate()}
          >
            {t('admin.stock.sendTransferAction')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-2 text-body-sm">
        {(d?.lines ?? []).map((l) => (
          <div key={l.lineId} className="flex items-center justify-between gap-2 rounded-control border border-line px-3 py-2">
            <span>{skuLabel(l.skuId)}</span>
            <span className="font-mono tabular-nums">{`${formatQtyText(l.qtyInput, locale)} ${l.uomCode}`}</span>
          </div>
        ))}
      </div>
      {d && cancelOpen ? (
        <CancelDraftDialog
          open={cancelOpen}
          kind="TRANSFER"
          id={d.id}
          docNo={d.docNo}
          onClose={() => setCancelOpen(false)}
          onCanceled={() => {
            setCancelOpen(false)
            onFinished(transferId)
            onClose()
          }}
        />
      ) : null}
    </Dialog>
  )
}

function ReceiveTransferDialog({ transferId, onClose }: { transferId: string; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const detailQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'transfer', transferId],
    queryFn: () => getTransferFn({ data: { id: transferId } }),
  })
  const skus = useSkuOptions({ stockableOnly: true })
  const [received, setReceived] = useState<Record<string, string>>({})
  const [closeReason, setCloseReason] = useState('')

  const receiveMut = useMutation({
    mutationFn: async () => {
      const d = detailQuery.data!
      const allZero = d.lines.every((l) => Number(received[l.lineId] ?? '0') === 0)
      return unwrapAction(
        await receiveTransferFn({
          data: {
            id: d.id,
            lines: d.lines.map((l) => ({ lineId: l.lineId, qtyReceivedBase: (received[l.lineId] ?? '0').trim() || '0' })),
            closeReasonCode: allZero ? 'OTHER' : null,
            closeReasonText: allZero ? closeReason.trim() : null,
          },
        }),
      )
    },
    onSuccess: async (res) => {
      toast.show({ tone: 'success', message: t('admin.stock.transferReceived', { docNo: res.docNo }) })
      await invalidate()
      onClose()
    },
    onError: showStockError,
  })

  const d = detailQuery.data
  const badLine = (d?.lines ?? []).find((l) => received[l.lineId] === QTY_INPUT_INVALID)
  const allZero = (d?.lines ?? []).every((l) => Number(received[l.lineId] ?? '0') === 0)
  const receiveIssues: FormIssue<'qty' | 'closeReason'>[] = []
  if (badLine) receiveIssues.push({ field: 'qty', focusId: `rcv-${badLine.lineId}` })
  if (allZero && closeReason.trim() === '') receiveIssues.push({ field: 'closeReason', focusId: 'rcv-reason' })
  const receiveForm = useFormIssues(receiveIssues)
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('admin.stock.receiveTitle')}
      description={d ? d.docNo : undefined}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="md" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            size="md"
            disabled={!d}
            loading={receiveMut.isPending}
            onClick={() => receiveForm.guard() && receiveMut.mutate()}
          >
            {t('admin.stock.receiveConfirm')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {(d?.lines ?? []).map((l) => {
          const sku = skus.find((s) => s.skuId === l.skuId)
          return (
            <Field key={l.lineId} label={`${sku?.skuCode ?? l.skuId} — ${t('admin.stock.sentQty', { qty: formatQtyText(l.qtySentBase, locale) })}`} htmlFor={`rcv-${l.lineId}`}>
              <QtyInput
                id={`rcv-${l.lineId}`}
                value={received[l.lineId] ?? ''}
                onChange={(next) => setReceived((cur) => ({ ...cur, [l.lineId]: next }))}
              />
            </Field>
          )
        })}
        <Field
          label={t('admin.stock.closeReason')}
          htmlFor="rcv-reason"
          hint={t('admin.stock.closeReasonHint')}
          error={receiveForm.has('closeReason') ? t('admin.stock.err.closeReasonRequired') : undefined}
        >
          <Input id="rcv-reason" invalid={receiveForm.has('closeReason')} value={closeReason} maxLength={200} onChange={(e) => setCloseReason(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  )
}
