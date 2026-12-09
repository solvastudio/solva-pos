import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Dialog, Field, FieldError, Input, MoneyInput, QTY_INPUT_INVALID, QtyInput, Segmented, Select, useToast } from '~/components/ui'
import { getGrFn, listGrFn, listGrLineNetStatesFn } from '~/functions/inventory/stock-read.fn'
import { postGraFn, previewGraFn, saveGraDraftFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { formatMoney, formatQtyText, toMoney, type LocaleId } from '~/lib/kernel'
import {
  GR_ADJUSTMENT_REASONS,
  type GrAdjustmentQtyMode,
  type GrAdjustmentReason,
} from '~/modules/inventory/shared'
import {
  autoSplit,
  defaultValueNegativeForReason,
  emptyGraForm,
  linesFromNetStates,
  toGraDraftInput,
  type GraFormLine,
  type GraFormState,
} from './gra-form-state'
import type { GraPostResultView, GrRow } from './stock-doc-types'
import { CancelDraftDialog } from './CancelDraftDialog'
import { unwrapAction, useFormIssues, useSkuOptions, useStockErrorToast, useStockInvalidate, type FormIssue } from './stock-shared'

export interface GraFormProps {
  initial: GraFormState | null
  draftDocNo?: string | null
  /** Preselected goods receipt for a new draft (from the GR detail panel). */
  goodsReceiptId?: string
  canViewCost: boolean
  onDone: () => void
}

function formatSignedMoney(amount: number, locale: LocaleId): string {
  const formatted = formatMoney(toMoney(amount), locale)
  return amount > 0 ? `+${formatted}` : formatted
}

function isNonZeroQtyText(raw: string): boolean {
  const trimmed = raw.trim()
  if (trimmed === '') return false
  const n = Number(trimmed)
  return Number.isNaN(n) || n !== 0
}

export function GraForm({ initial, draftDocNo = null, goodsReceiptId, canViewCost, onDone }: GraFormProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const skus = useSkuOptions({ stockableOnly: true })

  const [state, setState] = useState<GraFormState>(
    () => initial ?? emptyGraForm(goodsReceiptId ?? ''),
  )
  const [syncedGrId, setSyncedGrId] = useState<string>(() =>
    initial && initial.lines.length > 0 ? initial.goodsReceiptId : '',
  )
  const [splitAmount, setSplitAmount] = useState<number | null>(null)
  const [splitNegative, setSplitNegative] = useState<boolean>(false)
  const [previewResult, setPreviewResult] = useState<GraPostResultView | null>(null)

  const grListQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'gr'],
    queryFn: () => listGrFn({ data: {} }),
  })
  const postedGrs = useMemo(
    () => ((grListQuery.data ?? []) as readonly GrRow[]).filter((g) => g.status === 'POSTED'),
    [grListQuery.data],
  )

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
  // BR-STK-048: a GR from a non-PKP supplier has no PPN to correct (unknown while loading -> keep the option).
  const supplierIsPkp = grDetailQuery.data?.supplierIsPkp ?? true
  const reasonOptions = GR_ADJUSTMENT_REASONS.filter(
    (r) => r !== 'KOREKSI_PPN' || supplierIsPkp || state.reason === 'KOREKSI_PPN',
  )

  useEffect(() => {
    if (!state.goodsReceiptId || !netStatesQuery.data || syncedGrId === state.goodsReceiptId) return
    setSyncedGrId(state.goodsReceiptId)
    setState((cur) =>
      cur.goodsReceiptId === state.goodsReceiptId
        ? { ...cur, lines: linesFromNetStates(netStatesQuery.data, cur.reason) }
        : cur,
    )
  }, [state.goodsReceiptId, netStatesQuery.data, syncedGrId])

  const updateLine = (grLineId: string, patch: Partial<GraFormLine>) =>
    setState((cur) => ({
      ...cur,
      lines: cur.lines.map((l) => (l.grLineId === grLineId ? { ...l, ...patch } : l)),
    }))

  const handleGrChange = (nextGrId: string) => {
    setSyncedGrId('')
    setSplitAmount(null)
    setPreviewResult(null)
    setState((cur) => ({
      ...cur,
      goodsReceiptId: nextGrId,
      lines: [],
    }))
  }

  const handleReasonChange = (nextReason: GrAdjustmentReason) => {
    setSplitAmount(null)
    setSplitNegative(defaultValueNegativeForReason(nextReason))
    setPreviewResult(null)
    setState((cur) => ({
      ...cur,
      reason: nextReason,
      lines: linesFromNetStates(netStatesQuery.data ?? cur.lines, nextReason),
    }))
  }

  const weights = useMemo(
    () =>
      state.lines.map((l) =>
        state.reason === 'KOREKSI_PPN'
          ? l.taxable
            ? (l.netPpn ?? 0)
            : 0
          : (l.netCostValue ?? 0),
      ),
    [state.lines, state.reason],
  )
  const totalWeight = useMemo(() => weights.reduce((a, w) => a + w, 0), [weights])

  const applyAutoSplit = () => {
    if (!splitAmount || totalWeight <= 0) return
    const negative =
      state.reason === 'BIAYA_SUSULAN'
        ? false
        : state.reason === 'REBATE'
          ? true
          : splitNegative
    const signedTotal = negative ? -splitAmount : splitAmount
    const parts = autoSplit(signedTotal, weights)
    setState((cur) => ({
      ...cur,
      lines: cur.lines.map((l, idx) => {
        const part = parts[idx] ?? 0
        if (cur.reason === 'KOREKSI_PPN') {
          return {
            ...l,
            ppnAbs: part === 0 ? null : Math.abs(part),
            ppnNegative: part < 0,
          }
        }
        return {
          ...l,
          valueAbs: part === 0 ? null : Math.abs(part),
          valueNegative: part < 0 ? true : defaultValueNegativeForReason(cur.reason),
        }
      }),
    }))
  }

  const draftPayload = useMemo(() => toGraDraftInput(state), [state])
  const firstLineId = state.lines[0]?.grLineId ?? ''
  const linePrefix = state.reason === 'KOREKSI_QTY' ? 'gra-qd-' : state.reason === 'KOREKSI_PPN' ? 'gra-ppn-' : 'gra-val-'
  const badQtyLine = state.lines.find((l) => l.qtyDelta === QTY_INPUT_INVALID || l.qtyBonusDelta === QTY_INPUT_INVALID)
  const issues: FormIssue<'grRef' | 'lines' | 'qty'>[] = []
  if (state.goodsReceiptId === '') issues.push({ field: 'grRef', focusId: 'gra-gr-ref' })
  else if (draftPayload.lines.length === 0) issues.push({ field: 'lines', focusId: `${linePrefix}${firstLineId}` })
  if (badQtyLine) {
    const prefix = badQtyLine.qtyDelta === QTY_INPUT_INVALID ? 'gra-qd-' : 'gra-qb-'
    issues.push({ field: 'qty', focusId: `${prefix}${badQtyLine.grLineId}` })
  }
  const form = useFormIssues(issues)

  const [docNo, setDocNo] = useState<string | null>(draftDocNo)
  const [cancelOpen, setCancelOpen] = useState(false)

  const saveMut = useMutation({
    mutationFn: async () => unwrapAction(await saveGraDraftFn({ data: toGraDraftInput(state) })),
    onSuccess: async (res) => {
      setState((cur) => ({ ...cur, id: res.id }))
      setDocNo(res.docNo)
      toast.show({ tone: 'success', message: t('admin.stock.gra.draftSaved', { docNo: res.docNo }) })
      await invalidate()
    },
    onError: showStockError,
  })

  const preparePostMut = useMutation({
    mutationFn: async () => {
      const saved = unwrapAction(await saveGraDraftFn({ data: toGraDraftInput(state) }))
      const preview = unwrapAction(await previewGraFn({ data: { id: saved.id } }))
      return { savedId: saved.id, docNo: saved.docNo, preview }
    },
    onSuccess: ({ savedId, docNo: savedDocNo, preview }) => {
      setState((cur) => ({ ...cur, id: savedId }))
      setDocNo(savedDocNo)
      setPreviewResult(preview)
    },
    onError: showStockError,
  })

  const postMut = useMutation({
    mutationFn: async (id: string) => unwrapAction(await postGraFn({ data: { id } })),
    onSuccess: async (res) => {
      setPreviewResult(null)
      toast.show({ tone: 'success', message: t('admin.stock.gra.posted', { docNo: res.docNo }) })
      await invalidate()
      onDone()
    },
    onError: (err) => {
      setPreviewResult(null)
      showStockError(err)
    },
  })

  const skuInfo = (skuId: string) => {
    const sku = skus.find((s) => s.skuId === skuId)
    return {
      label: sku ? `${sku.skuCode} — ${sku.productName}` : skuId,
      uomCode: sku?.baseUomCode ?? '',
    }
  }

  const submittedLines = useMemo(
    () =>
      draftPayload.lines
        .map((dl) => state.lines.find((l) => l.grLineId === dl.grLineId))
        .filter((l): l is GraFormLine => l !== undefined),
    [draftPayload.lines, state.lines],
  )

  const signOptions = [
    { value: 'PLUS', label: t('admin.stock.gra.signPlus') },
    { value: 'MINUS', label: t('admin.stock.gra.signMinus') },
  ]
  const dash = t('common.dash')

  return (
    <section aria-labelledby="gra-form-title" className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <h2 id="gra-form-title" className="text-h3 font-semibold text-ink">
          {t('admin.stock.gra.formTitle')}
        </h2>
        <Button variant="secondary" size="sm" onClick={onDone}>
          {t('common.back')}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Field
          label={t('admin.stock.gra.grRef')}
          htmlFor="gra-gr-ref"
          className="min-w-0"
          error={form.has('grRef') ? t('validation.selectRequired', { field: t('admin.stock.gra.grRef') }) : undefined}
        >
          <Select
            id="gra-gr-ref"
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
        <Field label={t('admin.stock.gra.reasonLabel')} htmlFor="gra-reason" className="min-w-0">
          <Select
            id="gra-reason"
            size="md"
            options={reasonOptions.map((r) => ({
              value: r,
              label: t(`admin.stock.gra.reason.${r}`),
            }))}
            value={state.reason}
            onValueChange={(v) => handleReasonChange(v as GrAdjustmentReason)}
          />
        </Field>
      </div>

      {grDetailQuery.data?.isPkp && state.reason === 'KOREKSI_PPN' ? (
        <div role="status" className="rounded-control bg-info-soft p-3 text-body-sm text-info-ink">
          {t('admin.stock.gra.pkpPpnNotice')}
        </div>
      ) : null}

      {canViewCost && state.reason !== 'KOREKSI_QTY' && state.lines.length > 0 ? (
        <div className="flex flex-wrap items-end gap-3 rounded-control border border-line bg-surface-sunken/50 p-3">
          {state.reason === 'KOREKSI_HARGA' || state.reason === 'KOREKSI_PPN' ? (
            <Segmented
              size="sm"
              ariaLabel={t('admin.stock.gra.autoSplitAmount')}
              options={signOptions}
              value={splitNegative ? 'MINUS' : 'PLUS'}
              onChange={(v) => setSplitNegative(v === 'MINUS')}
            />
          ) : null}
          <Field label={t('admin.stock.gra.autoSplitAmount')} htmlFor="gra-split-amount" className="min-w-44 flex-1">
            <MoneyInput
              id="gra-split-amount"
              ariaLabel={t('admin.stock.gra.autoSplitAmount')}
              value={splitAmount}
              onChange={setSplitAmount}
            />
          </Field>
          <Button
            variant="secondary"
            size="md"
            disabled={totalWeight <= 0 || !splitAmount}
            onClick={applyAutoSplit}
          >
            {t('admin.stock.gra.autoSplit')}
          </Button>
        </div>
      ) : null}

      {state.lines.length > 0 ? (
        <div className="overflow-hidden rounded-control border border-line bg-surface">
          {state.reason === 'KOREKSI_QTY' ? (
            <div className="hidden grid-cols-[minmax(12rem,2fr)_minmax(6rem,0.9fr)_minmax(5.5rem,0.8fr)_minmax(5.5rem,0.8fr)_minmax(11rem,1.6fr)] items-center gap-3 border-b border-line bg-surface-subtle px-3 py-2 text-label-sm font-semibold text-ink-soft lg:grid">
              <span>{t('admin.stock.colItem')}</span>
              <span className="text-right">{t('admin.stock.gra.colNetQty')}</span>
              <span>{t('admin.stock.gra.colQtyDelta')}</span>
              <span>{t('admin.stock.gra.colBonusDelta')}</span>
              <span>{t('admin.stock.gra.colValueDelta')}</span>
            </div>
          ) : (
            <div className="hidden grid-cols-[minmax(13rem,2.2fr)_minmax(6.5rem,0.9fr)_minmax(12rem,1.6fr)] items-center gap-3 border-b border-line bg-surface-subtle px-3 py-2 text-label-sm font-semibold text-ink-soft md:grid">
              <span>{t('admin.stock.colItem')}</span>
              <span className="text-right">{t('admin.stock.gra.colNetQty')}</span>
              <span>
                {state.reason === 'KOREKSI_PPN' ? t('admin.stock.gra.colPpnDelta') : t('admin.stock.gra.colValueDelta')}
              </span>
            </div>
          )}

          {state.lines.map((line) => {
            const info = skuInfo(line.skuId)
            const qtyFilled = isNonZeroQtyText(line.qtyDelta)
            const paidBaseZero = Number(line.qtyBase) <= 0
            const showSign = state.reason === 'KOREKSI_HARGA' || state.reason === 'KOREKSI_QTY'
            const unitCode = line.baseUomCode || info.uomCode
            const netFormatted = formatQtyText(line.netQtyBase, locale)
            const netQtyText = unitCode ? `${netFormatted} ${unitCode}` : netFormatted

            if (state.reason === 'KOREKSI_QTY') {
              return (
                <div
                  key={line.grLineId}
                  className="grid grid-cols-1 gap-3 border-b border-line p-3.5 last:border-b-0 hover:bg-surface-hover/40 lg:grid-cols-[minmax(12rem,2fr)_minmax(6rem,0.9fr)_minmax(5.5rem,0.8fr)_minmax(5.5rem,0.8fr)_minmax(11rem,1.6fr)] lg:items-center lg:px-3 lg:py-2.5"
                >
                  <span className="font-medium text-ink">{info.label}</span>
                  <div className="flex items-center justify-between text-body-sm text-ink-soft lg:justify-end">
                    <span className="lg:hidden">{`${t('admin.stock.gra.colNetQty')}:`}</span>
                    <span className="font-mono tabular-nums text-ink">{netQtyText}</span>
                  </div>
                  <div className="flex min-w-0 flex-col gap-1">
                    <label
                      htmlFor={`gra-qd-${line.grLineId}`}
                      className="text-label-sm font-medium text-ink-soft lg:hidden"
                    >
                      {t('admin.stock.gra.colQtyDelta')}
                    </label>
                    <QtyInput
                      id={`gra-qd-${line.grLineId}`}
                      ariaLabel={t('admin.stock.gra.colQtyDelta')}
                      value={line.qtyDelta}
                      onChange={(next) =>
                        updateLine(line.grLineId, {
                          qtyDelta: next,
                          qtyMode: isNonZeroQtyText(next) ? line.qtyMode : null,
                        })
                      }
                    />
                  </div>
                  <div className="flex min-w-0 flex-col gap-1">
                    <label
                      htmlFor={`gra-qb-${line.grLineId}`}
                      className="text-label-sm font-medium text-ink-soft lg:hidden"
                    >
                      {t('admin.stock.gra.colBonusDelta')}
                    </label>
                    <QtyInput
                      id={`gra-qb-${line.grLineId}`}
                      ariaLabel={t('admin.stock.gra.colBonusDelta')}
                      value={line.qtyBonusDelta}
                      onChange={(next) => updateLine(line.grLineId, { qtyBonusDelta: next })}
                    />
                  </div>
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-label-sm font-medium text-ink-soft lg:hidden">
                      {t('admin.stock.gra.colValueDelta')}
                    </span>
                    <div className="flex min-w-0 items-center gap-2">
                      <Segmented
                        size="sm"
                        className="shrink-0"
                        ariaLabel={`${t('admin.stock.gra.colValueDelta')} ${line.lineNo}`}
                        options={signOptions}
                        value={line.valueNegative ? 'MINUS' : 'PLUS'}
                        onChange={(v) => updateLine(line.grLineId, { valueNegative: v === 'MINUS' })}
                      />
                      <MoneyInput
                        id={`gra-val-${line.grLineId}`}
                        className="min-w-0 flex-1"
                        ariaLabel={`${t('admin.stock.gra.colValueDelta')} ${info.label}`}
                        value={line.valueAbs}
                        onChange={(val) => updateLine(line.grLineId, { valueAbs: val })}
                      />
                    </div>
                  </div>
                  {qtyFilled ? (
                    <div className="flex flex-col gap-1 border-t border-dashed border-line/80 pt-2 lg:col-span-full">
                      <span className="text-label font-medium text-ink">{t('admin.stock.gra.colQtyMode')}</span>
                      <Segmented
                        size="sm"
                        ariaLabel={t('admin.stock.gra.colQtyMode')}
                        options={[
                          {
                            value: 'UNIT_PRICE',
                            label: t('admin.stock.gra.modeUnitPrice'),
                            disabled: paidBaseZero,
                          },
                          { value: 'TOTAL', label: t('admin.stock.gra.modeTotal') },
                        ]}
                        value={line.qtyMode ?? ''}
                        onChange={(v) => updateLine(line.grLineId, { qtyMode: v as GrAdjustmentQtyMode })}
                      />
                      {line.qtyMode ? (
                        <span className="text-caption text-ink-soft">
                          {line.qtyMode === 'UNIT_PRICE'
                            ? t('admin.stock.gra.modeUnitPriceHelp')
                            : t('admin.stock.gra.modeTotalHelp')}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            }

            return (
              <div
                key={line.grLineId}
                className="grid grid-cols-1 gap-3 border-b border-line p-3.5 last:border-b-0 hover:bg-surface-hover/40 md:grid-cols-[minmax(13rem,2.2fr)_minmax(6.5rem,0.9fr)_minmax(12rem,1.6fr)] md:items-center md:px-3 md:py-2.5"
              >
                <span className="font-medium text-ink">{info.label}</span>
                <div className="flex items-center justify-between text-body-sm text-ink-soft md:justify-end">
                  <span className="md:hidden">{`${t('admin.stock.gra.colNetQty')}:`}</span>
                  <span className="font-mono tabular-nums text-ink">{netQtyText}</span>
                </div>

                {state.reason === 'KOREKSI_PPN' ? (
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-label-sm font-medium text-ink-soft md:hidden">
                      {t('admin.stock.gra.colPpnDelta')}
                    </span>
                    <div className="flex min-w-0 items-center gap-2">
                      <Segmented
                        size="sm"
                        className="shrink-0"
                        disabled={!line.taxable}
                        ariaLabel={`${t('admin.stock.gra.colPpnDelta')} ${line.lineNo}`}
                        options={signOptions}
                        value={line.ppnNegative ? 'MINUS' : 'PLUS'}
                        onChange={(v) => updateLine(line.grLineId, { ppnNegative: v === 'MINUS' })}
                      />
                      <MoneyInput
                        id={`gra-ppn-${line.grLineId}`}
                        className="min-w-0 flex-1"
                        disabled={!line.taxable}
                        ariaLabel={`${t('admin.stock.gra.colPpnDelta')} ${info.label}`}
                        value={line.ppnAbs}
                        onChange={(val) => updateLine(line.grLineId, { ppnAbs: val })}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-label-sm font-medium text-ink-soft md:hidden">
                      {t('admin.stock.gra.colValueDelta')}
                    </span>
                    <div className="flex min-w-0 items-center gap-2">
                      {showSign ? (
                        <Segmented
                          size="sm"
                          className="shrink-0"
                          ariaLabel={`${t('admin.stock.gra.colValueDelta')} ${line.lineNo}`}
                          options={signOptions}
                          value={line.valueNegative ? 'MINUS' : 'PLUS'}
                          onChange={(v) => updateLine(line.grLineId, { valueNegative: v === 'MINUS' })}
                        />
                      ) : null}
                      <MoneyInput
                        id={`gra-val-${line.grLineId}`}
                        className="min-w-0 flex-1"
                        ariaLabel={`${t('admin.stock.gra.colValueDelta')} ${info.label}`}
                        value={line.valueAbs}
                        onChange={(val) => updateLine(line.grLineId, { valueAbs: val })}
                      />
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ) : null}

      {form.has('lines') ? <FieldError>{t('admin.stock.err.docNeedsLine')}</FieldError> : null}

      <Field label={t('admin.stock.gr.note')} htmlFor="gra-note">
        <Input
          id="gra-note"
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
            {t('admin.stock.gra.postAction')}
          </Button>
        ) : null}
      </div>

      <Dialog
        open={previewResult !== null}
        onOpenChange={(open) => !open && setPreviewResult(null)}
        title={t('admin.stock.gra.postTitle')}
        size="md"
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
              {t('admin.stock.gra.postAction')}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3 text-body-sm">
          {canViewCost && previewResult ? (
            <div className="overflow-x-auto rounded-control border border-line">
              <table className="w-full text-left text-body-sm">
                <thead className="border-b border-line bg-surface-sunken text-caption text-ink-soft">
                  <tr>
                    <th className="p-2">{t('admin.stock.colItem')}</th>
                    <th className="p-2 text-right">{t('admin.stock.gra.toStock')}</th>
                    <th className="p-2 text-right">{t('admin.stock.gra.toCogs')}</th>
                  </tr>
                </thead>
                <tbody>
                  {previewResult.lines.map((pl, idx) => {
                    const matched = submittedLines[idx]
                    const label = matched ? skuInfo(matched.skuId).label : `#${pl.lineNo}`
                    return (
                      <tr key={pl.lineId} className="border-b border-line last:border-b-0">
                        <td className="p-2">{label}</td>
                        <td className="p-2 text-right font-mono tabular-nums">
                          {pl.stockValueDelta !== null ? formatSignedMoney(pl.stockValueDelta, locale) : dash}
                        </td>
                        <td className="p-2 text-right font-mono tabular-nums">
                          {pl.cogsDelta !== null ? formatSignedMoney(pl.cogsDelta, locale) : dash}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
          <p className="text-ink-soft">{t('admin.stock.gra.postHelp')}</p>
        </div>
      </Dialog>
      {state.id ? (
        <CancelDraftDialog
          open={cancelOpen}
          kind="GRA"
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
