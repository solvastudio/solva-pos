import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Dialog, Field, FieldError, Input, MoneyInput, QTY_INPUT_INVALID, QtyInput, Select, useToast } from '~/components/ui'
import { getGrFn, listGrFn, listGrLineNetStatesFn, listSuppliersFn } from '~/functions/inventory/stock-read.fn'
import { postGrrFn, previewGrrFn, saveGrrDraftFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { formatMoney, formatQtyText, toMoney, type LocaleId } from '~/lib/kernel'
import {
  emptyGrrForm,
  grrLinesFromNetStates,
  toGrrDraftInput,
  type GrrFormLine,
  type GrrFormState,
} from './grr-form-state'
import type { GrrPostResultView, GrRow } from './stock-doc-types'
import { CancelDraftDialog } from './CancelDraftDialog'
import { unwrapAction, useFormIssues, useSkuOptions, useStockErrorToast, useStockInvalidate, type FormIssue } from './stock-shared'

export interface GrrFormProps {
  initial: GrrFormState | null
  draftDocNo?: string | null
  goodsReceiptId?: string
  canViewCost: boolean
  onDone: () => void
}

function formatSignedMoney(amount: number, locale: LocaleId): string {
  const formatted = formatMoney(toMoney(amount), locale)
  return amount > 0 ? `+${formatted}` : formatted
}

export function GrrForm({ initial, draftDocNo = null, goodsReceiptId, canViewCost, onDone }: GrrFormProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const skus = useSkuOptions({ stockableOnly: true })

  const [state, setState] = useState<GrrFormState>(() => initial ?? emptyGrrForm(goodsReceiptId ?? ''))
  const [syncedGrId, setSyncedGrId] = useState<string>(() =>
    initial && initial.lines.length > 0 ? initial.goodsReceiptId : '',
  )
  const [previewResult, setPreviewResult] = useState<GrrPostResultView | null>(null)

  const grListQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'gr'],
    queryFn: () => listGrFn({ data: {} }),
  })
  const postedGrs = useMemo(
    () => ((grListQuery.data ?? []) as readonly GrRow[]).filter((g) => g.status === 'POSTED'),
    [grListQuery.data],
  )

  const suppliersQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'suppliers', true],
    queryFn: () => listSuppliersFn({ data: { includeInactive: true } }),
  })

  const netStatesQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'gr-line-states', state.goodsReceiptId],
    queryFn: () => listGrLineNetStatesFn({ data: { goodsReceiptId: state.goodsReceiptId } }),
    enabled: state.goodsReceiptId !== '',
  })

  const grDetailQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'gr', state.goodsReceiptId],
    queryFn: () => getGrFn({ data: { id: state.goodsReceiptId } }),
    enabled: state.goodsReceiptId !== '',
  })

  useEffect(() => {
    if (!state.goodsReceiptId || !netStatesQuery.data || syncedGrId === state.goodsReceiptId) return
    setSyncedGrId(state.goodsReceiptId)
    setState((cur) =>
      cur.goodsReceiptId === state.goodsReceiptId
        ? { ...cur, lines: grrLinesFromNetStates(netStatesQuery.data) }
        : cur,
    )
  }, [state.goodsReceiptId, netStatesQuery.data, syncedGrId])

  const selectedGr = postedGrs.find((g) => g.id === state.goodsReceiptId)
  const supplierId = grDetailQuery.data?.supplierId ?? selectedGr?.supplierId
  const supplierName =
    (suppliersQuery.data ?? []).find((s) => s.id === supplierId)?.name ?? t('common.dash')
  // PPN on a return exists only for a PKP legal entity buying from a PKP supplier (BR-STK-036/048).
  const isPkp = (grDetailQuery.data?.isPkp ?? false) && (grDetailQuery.data?.supplierIsPkp ?? false)

  const updateLine = (grLineId: string, patch: Partial<GrrFormLine>) =>
    setState((cur) => ({
      ...cur,
      lines: cur.lines.map((l) => (l.grLineId === grLineId ? { ...l, ...patch } : l)),
    }))

  const handleGrChange = (nextGrId: string) => {
    setSyncedGrId('')
    setPreviewResult(null)
    setState((cur) => ({
      ...cur,
      goodsReceiptId: nextGrId,
      ppnAmount: null,
      ppnEdited: false,
      lines: [],
    }))
  }

  const draftPayload = useMemo(() => toGrrDraftInput(state), [state])
  const badQtyLine = state.lines.find((l) => l.qty === QTY_INPUT_INVALID)
  const issues: FormIssue<'grRef' | 'lines' | 'qty'>[] = []
  if (state.goodsReceiptId === '') issues.push({ field: 'grRef', focusId: 'grr-gr-ref' })
  else if (draftPayload.lines.length === 0) issues.push({ field: 'lines', focusId: `grr-qty-${state.lines[0]?.grLineId ?? ''}` })
  if (badQtyLine) issues.push({ field: 'qty', focusId: `grr-qty-${badQtyLine.grLineId}` })
  const form = useFormIssues(issues)

  const [docNo, setDocNo] = useState<string | null>(draftDocNo)
  const [cancelOpen, setCancelOpen] = useState(false)

  const saveMut = useMutation({
    mutationFn: async () => unwrapAction(await saveGrrDraftFn({ data: toGrrDraftInput(state) })),
    onSuccess: async (res) => {
      setState((cur) => ({ ...cur, id: res.id, ppnAmount: res.ppnAmount }))
      setDocNo(res.docNo)
      toast.show({ tone: 'success', message: t('admin.stock.grr.draftSaved', { docNo: res.docNo }) })
      await invalidate()
    },
    onError: showStockError,
  })

  const preparePostMut = useMutation({
    mutationFn: async () => {
      const saved = unwrapAction(await saveGrrDraftFn({ data: toGrrDraftInput(state) }))
      const preview = unwrapAction(await previewGrrFn({ data: { id: saved.id } }))
      return { saved, preview }
    },
    onSuccess: ({ saved, preview }) => {
      setState((cur) => ({ ...cur, id: saved.id, ppnAmount: saved.ppnAmount }))
      setDocNo(saved.docNo)
      setPreviewResult(preview)
    },
    onError: showStockError,
  })

  const postMut = useMutation({
    mutationFn: async (id: string) => unwrapAction(await postGrrFn({ data: { id } })),
    onSuccess: async (res) => {
      setPreviewResult(null)
      toast.show({ tone: 'success', message: t('admin.stock.grr.posted', { docNo: res.docNo }) })
      await invalidate()
      onDone()
    },
    onError: (err) => {
      setPreviewResult(null)
      showStockError(err)
    },
  })

  const skuLabel = (skuId: string) => {
    const sku = skus.find((s) => s.skuId === skuId)
    return sku ? `${sku.skuCode} — ${sku.productName}` : skuId
  }

  const totalOutFromStock = useMemo(() => {
    if (!previewResult) return null
    let sum = 0
    for (const l of previewResult.lines) {
      if (l.stockValueDelta === null) return null
      sum += -l.stockValueDelta
    }
    return sum
  }, [previewResult])

  const totalCogsDelta = useMemo(() => {
    if (!previewResult) return null
    let sum = 0
    for (const l of previewResult.lines) {
      if (l.cogsDelta === null) return null
      sum += l.cogsDelta
    }
    return sum
  }, [previewResult])

  return (
    <section aria-labelledby="grr-form-title" className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <h2 id="grr-form-title" className="text-h3 font-semibold text-ink">
          {t('admin.stock.grr.formTitle')}
        </h2>
        <Button variant="secondary" size="sm" onClick={onDone}>
          {t('common.back')}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end">
        <Field
          label={t('admin.stock.gra.grRef')}
          htmlFor="grr-gr-ref"
          className="min-w-0 md:col-span-6"
          error={form.has('grRef') ? t('validation.selectRequired', { field: t('admin.stock.gra.grRef') }) : undefined}
        >
          <Select
            id="grr-gr-ref"
            size="md"
            invalid={form.has('grRef')}
            disabled={state.id !== null}
            options={[
              { value: '', label: t('admin.stock.chooseItem') },
              ...postedGrs.map((g) => ({
                value: g.id,
                label: g.supplierRef ? `${g.docNo} · ${g.supplierRef}` : g.docNo,
              })),
            ]}
            value={state.goodsReceiptId}
            onValueChange={handleGrChange}
          />
        </Field>
        {state.goodsReceiptId ? (
          <div className="flex h-control-md items-center rounded-control border border-line bg-surface-sunken/50 px-3 text-body-sm text-ink-soft md:col-span-6">
            <span>{t('admin.stock.grr.supplierLabel', { name: supplierName })}</span>
          </div>
        ) : null}
      </div>

      {state.lines.length > 0 ? (
        <div className="overflow-hidden rounded-control border border-line bg-surface">
          <div className="hidden grid-cols-[minmax(13rem,2.2fr)_minmax(7rem,1fr)_minmax(8rem,1fr)] items-center gap-3 border-b border-line bg-surface-subtle px-3 py-2 text-label-sm font-semibold text-ink-soft md:grid">
            <span>{t('admin.stock.colItem')}</span>
            <span className="text-right">{t('admin.stock.grr.colRemaining')}</span>
            <span>{t('admin.stock.grr.colQty')}</span>
          </div>
          {state.lines.map((line) => (
            <div
              key={line.grLineId}
              className="grid grid-cols-1 gap-2.5 border-b border-line p-3.5 last:border-b-0 hover:bg-surface-hover/40 md:grid-cols-[minmax(13rem,2.2fr)_minmax(7rem,1fr)_minmax(8rem,1fr)] md:items-center md:gap-3 md:px-3 md:py-2.5"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <span className="font-medium text-ink">{skuLabel(line.skuId)}</span>
                <span className="text-caption text-ink-soft">
                  {t('admin.stock.lineUnit', { uom: line.uomCode || t('common.dash') })}
                </span>
              </div>
              <div className="flex items-center justify-between text-body-sm text-ink-soft md:justify-end">
                <span className="md:hidden">{`${t('admin.stock.grr.colRemaining')}:`}</span>
                <span className="font-mono tabular-nums text-ink">
                  {line.baseUomCode ? `${formatQtyText(line.netQtyBase, locale)} ${line.baseUomCode}` : formatQtyText(line.netQtyBase, locale)}
                </span>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <label
                  htmlFor={`grr-qty-${line.grLineId}`}
                  className="text-label-sm font-medium text-ink-soft md:hidden"
                >
                  {t('admin.stock.grr.colQty')}
                </label>
                <QtyInput
                  id={`grr-qty-${line.grLineId}`}
                  ariaLabel={t('admin.stock.grr.colQty')}
                  value={line.qty}
                  onChange={(next) => updateLine(line.grLineId, { qty: next })}
                />
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {isPkp ? (
        <div className="flex flex-wrap items-end gap-3 rounded-control border border-line bg-surface-sunken/40 p-3.5">
          <Field label={t('admin.stock.grr.ppnAmount')} htmlFor="grr-ppn" className="min-w-44 flex-1">
            <MoneyInput
              id="grr-ppn"
              ariaLabel={t('admin.stock.grr.ppnAmount')}
              value={state.ppnAmount}
              onChange={(val) => setState((cur) => ({ ...cur, ppnAmount: val, ppnEdited: true }))}
            />
            <span className="mt-1 text-caption text-ink-soft">{t('admin.stock.grr.ppnHelp')}</span>
          </Field>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setState((cur) => ({ ...cur, ppnEdited: false }))}
          >
            {t('admin.stock.grr.ppnReset')}
          </Button>
        </div>
      ) : null}

      {form.has('lines') ? <FieldError>{t('admin.stock.err.docNeedsLine')}</FieldError> : null}

      <Field label={t('admin.stock.gr.note')} htmlFor="grr-note">
        <Input
          id="grr-note"
          controlSize="md"
          className="w-full"
          maxLength={500}
          value={state.note}
          onChange={(e) => setState((cur) => ({ ...cur, note: e.target.value }))}
        />
      </Field>

      <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
        <Button variant="secondary" size="md" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        {state.id ? (
          <Button variant="secondary" size="md" onClick={() => setCancelOpen(true)}>
            {t('admin.stock.cancel.button')}
          </Button>
        ) : null}
        <Button
          variant="secondary"
          size="md"
          loading={saveMut.isPending}
          onClick={() => form.guard() && saveMut.mutate()}
        >
          {t('admin.stock.gr.saveDraft')}
        </Button>
        {/* A new document is saved as a draft before it can be posted (DESIGN SCR-A06). */}
        {state.id ? (
          <Button
            variant="primary"
            size="md"
            loading={preparePostMut.isPending || postMut.isPending}
            onClick={() => form.guard() && preparePostMut.mutate()}
          >
            {t('admin.stock.grr.postAction')}
          </Button>
        ) : null}
      </div>

      <Dialog
        open={previewResult !== null}
        onOpenChange={(open) => !open && setPreviewResult(null)}
        title={t('admin.stock.grr.postTitle')}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="md" onClick={() => setPreviewResult(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              size="md"
              loading={postMut.isPending}
              onClick={() => previewResult && postMut.mutate(previewResult.id)}
            >
              {t('admin.stock.grr.postAction')}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-2 text-body-sm">
          {canViewCost && totalOutFromStock !== null ? (
            <div className="flex justify-between">
              <span>{t('admin.stock.grr.valueOut')}</span>
              <span className="font-mono font-semibold tabular-nums">
                {formatMoney(toMoney(totalOutFromStock), locale)}
              </span>
            </div>
          ) : null}
          {canViewCost && totalCogsDelta !== null && totalCogsDelta !== 0 ? (
            <div className="flex justify-between">
              <span>{t('admin.stock.gra.toCogs')}</span>
              <span className="font-mono tabular-nums">{formatSignedMoney(totalCogsDelta, locale)}</span>
            </div>
          ) : null}
        </div>
      </Dialog>
      {state.id ? (
        <CancelDraftDialog
          open={cancelOpen}
          kind="GRR"
          id={state.id}
          docNo={docNo ?? ''}
          onClose={() => setCancelOpen(false)}
          onCanceled={() => {
            setCancelOpen(false)
            onDone()
          }}
        />
      ) : null}
    </section>
  )
}
