import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { Field, FieldError, Input, QTY_INPUT_INVALID, Select, useToast } from '~/components/ui'
import { getGrFn, listGrFn, listGrLineNetStatesFn } from '~/functions/inventory/stock-read.fn'
import { postGraFn, previewGraFn, saveGraDraftFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { DirtyBlocker } from '~/components/admin/DirtyBlocker'
import { useDirtyTracker } from '~/hooks/use-dirty-tracker'
import {
  GR_ADJUSTMENT_REASONS,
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
import type { GraPostResultView, GrRow, StockFormCallbacks } from './stock-doc-types'
import { GraAutoSplitBar, GraLinesTable, GraPostDialog } from './GraFormParts'
import { StockDocFooter } from './StockDocFooter'
import { formatSkuLabel, unwrapAction, useFormIssues, useStockErrorToast, useStockInvalidate, type FormIssue } from './stock-shared'

export interface GraFormProps extends StockFormCallbacks {
  initial: GraFormState | null
  draftDocNo?: string | null
  /** Preselected goods receipt for a new draft (`?goodsReceiptId=`). */
  goodsReceiptId?: string
  canViewCost: boolean
}

export function GraForm({
  initial,
  draftDocNo = null,
  goodsReceiptId,
  canViewCost,
  onSaved,
  onPosted,
  onClose,
  onCanceled,
}: GraFormProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()

  const [state, setState] = useState<GraFormState>(
    () => initial ?? emptyGraForm(goodsReceiptId ?? ''),
  )
  const { dirty, markSaved, touchProps } = useDirtyTracker(state)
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

  const saveMut = useMutation({
    mutationFn: async () => unwrapAction(await saveGraDraftFn({ data: toGraDraftInput(state) })),
    onSuccess: async (res) => {
      setState((cur) => ({ ...cur, id: res.id }))
      setDocNo(res.docNo)
      markSaved()
      toast.show({ tone: 'success', message: t('admin.stock.gra.draftSaved', { docNo: res.docNo }) })
      await invalidate()
      onSaved({ id: res.id, docNo: res.docNo })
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
      markSaved()
      setState((cur) => ({ ...cur, id: savedId }))
      setDocNo(savedDocNo)
      setPreviewResult(preview)
    },
    onError: showStockError,
  })

  const postMut = useMutation({
    mutationFn: async (id: string) => unwrapAction(await postGraFn({ data: { id } })),
    onSuccess: async (res, id) => {
      setPreviewResult(null)
      toast.show({ tone: 'success', message: t('admin.stock.gra.posted', { docNo: res.docNo }) })
      await invalidate()
      onPosted({ id, docNo: res.docNo })
    },
    onError: (err) => {
      setPreviewResult(null)
      showStockError(err)
    },
  })

  // Labels come from the receipt lines, so a SKU deactivated after the receipt still shows its name.
  const skuInfo = (skuId: string) => {
    const view = (netStatesQuery.data ?? []).find((v) => v.skuId === skuId)
    return {
      label: view ? formatSkuLabel(view) : skuId,
      uomCode: view?.baseUomCode ?? '',
    }
  }

  const submittedLines = useMemo(
    () =>
      draftPayload.lines
        .map((dl) => state.lines.find((l) => l.grLineId === dl.grLineId))
        .filter((l): l is GraFormLine => l !== undefined),
    [draftPayload.lines, state.lines],
  )

  return (
    <section
      aria-label={t('admin.stock.gra.formTitle')}
      className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5"
      {...touchProps}
    >
      <DirtyBlocker dirty={dirty} />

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
        <GraAutoSplitBar
          reason={state.reason}
          splitNegative={splitNegative}
          onSplitNegativeChange={setSplitNegative}
          splitAmount={splitAmount}
          onSplitAmountChange={setSplitAmount}
          disabled={totalWeight <= 0 || !splitAmount}
          onApply={applyAutoSplit}
        />
      ) : null}

      {state.lines.length > 0 ? (
        <GraLinesTable
          lines={state.lines}
          reason={state.reason}
          locale={locale}
          skuInfo={skuInfo}
          onUpdateLine={updateLine}
        />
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

      <StockDocFooter
        kind="GRA"
        draftId={state.id}
        docNo={docNo}
        postLabel={t('admin.stock.gra.postAction')}
        saving={saveMut.isPending}
        posting={preparePostMut.isPending || postMut.isPending}
        onSaveDraft={() => form.guard() && saveMut.mutate()}
        onPost={() => form.guard() && preparePostMut.mutate()}
        onDone={onClose}
        onCanceled={onCanceled}
      />

      <GraPostDialog
        previewResult={previewResult}
        canViewCost={canViewCost}
        locale={locale}
        posting={postMut.isPending}
        labelOf={(idx, lineNo) => {
          const matched = submittedLines[idx]
          return matched ? skuInfo(matched.skuId).label : `#${lineNo}`
        }}
        onClose={() => setPreviewResult(null)}
        onConfirm={(id) => postMut.mutate(id)}
      />
    </section>
  )
}
