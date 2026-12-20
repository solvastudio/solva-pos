import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { useTranslate } from '~/hooks/use-translate'
import { Button, Dialog, FieldError, Plus } from '~/components/ui'
import { getGrOutletContextFn, listSuppliersFn, lookupStockBarcodeFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { DirtyBlocker } from '~/components/admin/DirtyBlocker'
import { StockSkuPicker } from './StockSkuPicker'
import { useDirtyTracker } from '~/hooks/use-dirty-tracker'
import { formatMoney, toMoney } from '~/lib/kernel'
import type { SkuPickerOption } from '~/modules/catalog/shared'
import type { GrCostLineResult } from '~/modules/inventory/shared'
import { BarcodeScanInput } from './BarcodeScanInput'
import { GrAdjustmentsFields } from './GrAdjustmentsFields'
import { GrHeaderFields } from './GrHeaderFields'
import { GrSummaryBox } from './GrSummaryBox'
import { StockDocFooter } from './StockDocFooter'
import { GR_TABLE_COLS_NO_COST, GR_TABLE_COLS_WITH_COST, GrLineEditor } from './GrLineEditor'
import {
  addPickedGrLines,
  duplicateLineNumbers,
  emptyGrForm,
  emptyGrLine,
  GR_MAX_LINES,
  grPpnTriggerKey,
  validateGrForm,
  type GrFormErrorField,
  previewGrCosts,
  suggestGrFormPpn,
  type GrFormCharge,
  type GrFormLine,
  type GrFormState,
} from './gr-form-state'
import type { StockFormCallbacks, StockFormWarning } from './stock-doc-types'
import { useGrMutations } from './use-gr-mutations'
import { addOneScanQty, scanMatchesUnit, useKnownSkus, useOutletOptions } from './stock-shared'

export interface GrFormProps extends StockFormCallbacks {
  /** Existing draft to edit, or null for a new GR. */
  initial: GrFormState | null
  draftDocNo?: string | null
  copyNotice?: 'supplierCleared' | null
  canViewCost?: boolean
  /** Warnings carried over from the save that created this draft. */
  initialWarnings?: readonly StockFormWarning[]
}

export function GrForm({
  initial,
  draftDocNo = null,
  copyNotice = null,
  canViewCost = false,
  initialWarnings = [],
  onSaved,
  onPosted,
  onClose,
  onCanceled,
}: GrFormProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const translate = useTranslate()
  const { slug } = useCurrentTenant()
  const outlets = useOutletOptions()
  const suppliersQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'suppliers', false],
    queryFn: () => listSuppliersFn({ data: {} }),
  })

  const [state, setState] = useState<GrFormState>(() => initial ?? emptyGrForm())
  const { dirty, markSaved, touchProps } = useDirtyTracker(state)
  const lineSkuIds = useMemo(() => state.lines.map((l) => l.skuId), [state.lines])
  const { skus, remember, ensure, loading: skusLoading } = useKnownSkus(lineSkuIds)
  const skuById = useMemo(() => new Map(skus.map((s) => [s.skuId, s])), [skus])
  const usedSkuIds = useMemo(() => new Set(state.lines.flatMap((l) => (l.skuId ? [l.skuId] : []))), [state.lines])
  const remainingLines = GR_MAX_LINES - state.lines.filter((l) => l.skuId !== '').length
  /** `replaceKey` set = change the item of that line; null = add items. */
  const [stockPick, setStockPick] = useState<{ replaceKey: string | null } | null>(null)
  const [warnings, setWarnings] = useState<readonly StockFormWarning[]>(initialWarnings)
  const [confirmPostId, setConfirmPostId] = useState<string | null>(null)
  const [docNo, setDocNo] = useState<string | null>(draftDocNo)
  // Set by the first Save/Post click; errors then follow the form live (DESIGN CMP-28).
  const [submitMode, setSubmitMode] = useState<'draft' | 'post' | null>(null)

  const suppliers = suppliersQuery.data ?? []
  const defaultSupplierId = (suppliers.find((s) => s.isSystem) ?? suppliers[0])?.id ?? ''
  const effectiveSupplierId = copyNotice === 'supplierCleared' ? state.supplierId : state.supplierId || defaultSupplierId
  const supplierIsPkp = suppliers.find((s) => s.id === effectiveSupplierId)?.isPkp ?? false

  const ctxQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'gr-outlet', state.outletId],
    queryFn: () => getGrOutletContextFn({ data: { outletId: state.outletId } }),
    enabled: state.outletId !== '',
  })
  const isPkp = ctxQuery.data?.isPkp ?? false
  const ppnRate = ctxQuery.data?.ppnRate ?? null
  const outletToday = ctxQuery.data?.today ?? ''
  const invoiceDateDefaulted = useRef(false)
  useEffect(() => {
    if (invoiceDateDefaulted.current || state.id !== null || outletToday === '') return
    invoiceDateDefaulted.current = true
    if (state.supplierInvoiceDate === '') setState((s) => ({ ...s, supplierInvoiceDate: outletToday }))
  }, [outletToday, state.id, state.supplierInvoiceDate])

  const taxableBySku = useMemo(
    () => new Map(skus.map((s) => [s.skuId, s.taxable ?? true])),
    [skus],
  )
  const baseUomBySku = useMemo(() => new Map(skus.map((s) => [s.skuId, s.baseUomId])), [skus])
  const duplicates = useMemo(() => duplicateLineNumbers(state.lines, baseUomBySku), [state.lines, baseUomBySku])
  const preview = useMemo(
    () => previewGrCosts(state, { isPkp, taxableBySku }),
    [state, isPkp, taxableBySku],
  )
  const suggestedPpn = useMemo(
    () => (supplierIsPkp ? (skusLoading ? null : suggestGrFormPpn(state, { isPkp, taxableBySku, rate: ppnRate })) : 0),
    [supplierIsPkp, skusLoading, state, isPkp, taxableBySku, ppnRate],
  )
  const triggerKey = grPpnTriggerKey(state, effectiveSupplierId)
  const lastTriggerKey = useRef(triggerKey)
  // A new unsaved form (also a copy) takes the suggestion once it can be computed; an opened draft keeps its stored PPN.
  const ppnPending = useRef(state.id === null)
  useEffect(() => {
    if (triggerKey !== lastTriggerKey.current) {
      lastTriggerKey.current = triggerKey
      ppnPending.current = true
    }
    if (!ppnPending.current || suggestedPpn === null) return
    ppnPending.current = false
    if ((state.ppnAmount ?? 0) !== suggestedPpn) {
      setState((cur) => ({ ...cur, ppnAmount: suggestedPpn === 0 ? null : suggestedPpn }))
    }
  }, [triggerKey, suggestedPpn, state.ppnAmount])

  const resolveSupplierId = (s: GrFormState) =>
    copyNotice === 'supplierCleared' ? s.supplierId : s.supplierId || defaultSupplierId

  // Apply the PPN suggestion inside the same state transition whenever context is ready so the input and
  // hint never render one frame behind trigger edits (causing layout bounce). Keep the effect for async context loads.
  const applySuggestedPpn = (cur: GrFormState, next: GrFormState): GrFormState => {
    const prevSup = resolveSupplierId(cur)
    const nextSup = resolveSupplierId(next)
    if (grPpnTriggerKey(next, nextSup) === grPpnTriggerKey(cur, prevSup)) return next
    const nextIsPkpSupplier = suppliers.find((s) => s.id === nextSup)?.isPkp ?? false
    if (nextIsPkpSupplier && (next.outletId !== state.outletId || ctxQuery.data === undefined)) return next
    if (nextIsPkpSupplier && skusLoading) return next
    const sug = nextIsPkpSupplier ? suggestGrFormPpn(next, { isPkp, taxableBySku, rate: ppnRate }) : 0
    if (sug === null) return next
    return (next.ppnAmount ?? 0) === sug ? next : { ...next, ppnAmount: sug === 0 ? null : sug }
  }

  const updateState = (updater: (cur: GrFormState) => GrFormState) => {
    setWarnings([])
    setState((cur) => applySuggestedPpn(cur, updater(cur)))
  }

  const updateLine = (key: string, patch: Partial<GrFormLine>) =>
    updateState((cur) => ({
      ...cur,
      lines: cur.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    }))

  const updateCharge = (key: string, patch: Partial<GrFormCharge>) =>
    updateState((cur) => ({
      ...cur,
      charges: cur.charges.map((c) => (c.key === key ? { ...c, ...patch } : c)),
    }))

  const handlePicked = (picked: SkuPickerOption[]) => {
    remember(picked)
    const replaceKey = stockPick?.replaceKey ?? null
    if (replaceKey) {
      const only = picked[0]
      if (only) updateLine(replaceKey, { skuId: only.skuId, uomId: '', uomCode: '', taxable: only.taxable })
      return
    }
    updateState((cur) => addPickedGrLines(cur, picked))
  }

  const handleScan = async (barcode: string): Promise<string | null> => {
    const match = await lookupStockBarcodeFn({ data: { barcode, ...(state.outletId ? { outletId: state.outletId } : {}) } })
    if (!match) return t('admin.stock.scanUnknown')
    const [scanned] = await ensure([match.skuId])
    if (!scanned || scanned.productType === 'MENU_FNB') return t('admin.stock.scanNotInList')
    setWarnings([])
    const matchIdx = state.lines.findIndex((l) => l.skuId === match.skuId && scanMatchesUnit(l.uomId, match))
    if (matchIdx !== -1) {
      const nextQty = addOneScanQty(state.lines[matchIdx]!.qty)
      if (!nextQty) return t('admin.stock.scanQtyInvalid')
      setState((cur) =>
        applySuggestedPpn(cur, {
          ...cur,
          lines: cur.lines.map((l, i) =>
            i === matchIdx ? { ...l, uomId: match.uomId, uomCode: match.uomCode, qty: nextQty } : l,
          ),
        }),
      )
      return null
    }
    const emptyIdx = state.lines.findIndex((l) => !l.skuId && !l.qty)
    const nextLine: GrFormLine = {
      ...emptyGrLine(),
      skuId: match.skuId,
      uomId: match.uomId,
      uomCode: match.uomCode,
      taxable: scanned.taxable,
      qty: '1',
    }
    setState((cur) =>
      applySuggestedPpn(cur, {
        ...cur,
        lines: emptyIdx !== -1 ? cur.lines.map((l, i) => (i === emptyIdx ? nextLine : l)) : [...cur.lines, nextLine],
      }),
    )
    return null
  }

  const { saveMut, preparePostMut, postMut } = useGrMutations({
    state,
    effectiveSupplierId,
    ensure,
    setState,
    setDocNo,
    setWarnings,
    setConfirmPostId,
    markSaved,
    onSaved,
    onPosted,
  })

  // The rate is per outlet: without an outlet there is nothing to look up yet, so do not claim it is missing.
  const ppnSwitchHint =
    state.outletId === ''
      ? t('admin.stock.gr.ppnNeedsOutlet')
      : ctxQuery.isSuccess && ppnRate === null
        ? t('admin.stock.gr.noPpnRate')
        : state.pricesIncludePpn
          ? t('admin.stock.gr.pricesIncludePpnHelp')
          : null
  const formIssues = submitMode ? validateGrForm(state, effectiveSupplierId, submitMode) : []
  const hasIssue = (field: GrFormErrorField) => formIssues.some((i) => i.field === field)
  const submit = (mode: 'draft' | 'post') => {
    setSubmitMode(mode)
    const issues = validateGrForm(state, effectiveSupplierId, mode)
    if (issues.length > 0) {
      document.getElementById(issues[0]!.focusId)?.focus()
      return
    }
    if (mode === 'draft') saveMut.mutate()
    else preparePostMut.mutate()
  }

  const previewLinesByKey = useMemo(() => {
    const map = new Map<string, GrCostLineResult>()
    if (!preview.ok) return map
    const active = state.lines.filter((l) => l.skuId !== '')
    active.forEach((l, i) => {
      const resLine = preview.result.lines[i]
      if (resLine) map.set(l.key, resLine)
    })
    return map
  }, [preview, state.lines])

  const manualDocRemain = useMemo(() => {
    if (!preview.ok) return 0
    const sum = state.lines.filter((l) => l.skuId !== '').reduce((a, l) => a + (l.manualDocDiscountAlloc ?? 0), 0)
    return preview.typedDocDiscountAmount - sum
  }, [preview, state.lines])

  const manualChargeRemain = useMemo(() => {
    const chargesTotal = state.charges
      .filter((c) => c.label.trim() !== '' || c.amount !== null)
      .reduce((a, c) => a + (c.amount ?? 0), 0)
    const sum = state.lines.filter((l) => l.skuId !== '').reduce((a, l) => a + (l.manualChargeAlloc ?? 0), 0)
    return chargesTotal - sum
  }, [state.charges, state.lines])

  const fmt = (n: number) => formatMoney(toMoney(n), locale)

  return (
    <section
      aria-label={t('admin.stock.grFormTitle')}
      className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5"
      {...touchProps}
    >
      <DirtyBlocker dirty={dirty} />

      <GrHeaderFields
        state={state}
        updateState={updateState}
        hasIssue={hasIssue}
        outlets={outlets}
        suppliers={suppliers}
        effectiveSupplierId={effectiveSupplierId}
        copyNotice={copyNotice}
        outletToday={outletToday}
      />

      <div className="flex flex-col gap-3">
        <div className="rounded-control border border-line bg-surface lg:overflow-x-auto">
          <div className="min-w-0 lg:min-w-305">
            <div
              className={`hidden items-center gap-2.5 border-b border-line bg-surface-subtle px-3 py-2 text-label-sm font-semibold text-ink-soft lg:grid ${canViewCost ? GR_TABLE_COLS_WITH_COST : GR_TABLE_COLS_NO_COST}`}
            >
              <span>{t('admin.stock.colItem')}</span>
              <span>{t('admin.stock.gr.colUnit')}</span>
              <span>{t('admin.stock.gr.colQty')}</span>
              <span>{t('admin.stock.gr.colBonus')}</span>
              <span>{t('admin.stock.gr.priceUnit')}</span>
              <span>{t('admin.stock.gr.colGross')}</span>
              <span>{t('admin.stock.gr.colDiscount')}</span>
              <span className="text-right">{t('admin.stock.gr.colNet')}</span>
              <span className="text-center">{t('admin.stock.gr.colTaxable')}</span>
              {canViewCost ? <span className="text-right">{t('admin.stock.gr.colCost')}</span> : null}
              <span aria-hidden="true" />
            </div>

            {state.lines.map((line) => (
              <GrLineEditor
                key={line.key}
                line={line}
                sku={skuById.get(line.skuId)}
                onPickItem={() => setStockPick({ replaceKey: line.key })}
                preview={previewLinesByKey.get(line.key)}
                manualAlloc={state.allocMode === 'MANUAL'}
                canRemove={state.lines.length > 1}
                canViewCost={canViewCost}
                duplicateOfLineNo={duplicates.get(line.key)}
                formatMoney={fmt}
                onChange={(patch) => updateLine(line.key, patch)}
                onRemove={() => updateState((s) => ({ ...s, lines: s.lines.filter((l) => l.key !== line.key) }))}
              />
            ))}
          </div>
        </div>

        {hasIssue('lines') ? <FieldError>{t('admin.stock.err.docNeedsLine')}</FieldError> : null}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <Button
            variant="secondary"
            size="sm"
            className="shrink-0"
            leadingIcon={<Plus className="size-4" aria-hidden="true" />}
            onClick={() => updateState((s) => ({ ...s, lines: [...s.lines, emptyGrLine()] }))}
          >
            {t('admin.stock.addLine')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="shrink-0"
            disabled={remainingLines <= 0}
            leadingIcon={<Plus className="size-4" aria-hidden="true" />}
            onClick={() => setStockPick({ replaceKey: null })}
          >
            {t('admin.stock.addItems')}
          </Button>
          <BarcodeScanInput id="gr-scan" className="min-w-0 flex-1" onScan={handleScan} />
        </div>
      </div>

      <GrAdjustmentsFields
        state={state}
        updateState={updateState}
        updateCharge={updateCharge}
        preview={preview}
        fmt={fmt}
        supplierIsPkp={supplierIsPkp}
        ppnRate={ppnRate}
        suggestedPpn={suggestedPpn}
        ppnSwitchHint={ppnSwitchHint}
      />

      <GrSummaryBox
        isPkp={isPkp}
        allocMode={state.allocMode}
        preview={preview}
        fmt={fmt}
        manualDocRemain={manualDocRemain}
        manualChargeRemain={manualChargeRemain}
      />

      {warnings.map((w, idx) => (
        <div
          key={idx}
          role="status"
          className="rounded-control border border-warning-line bg-warning-soft p-3 text-body-sm text-warning-ink"
        >
          {translate(w.key, w.params)}
        </div>
      ))}

      <StockDocFooter
        kind="GR"
        draftId={state.id}
        docNo={docNo}
        postLabel={t('admin.stock.postGrAction')}
        saving={saveMut.isPending}
        posting={preparePostMut.isPending || postMut.isPending}
        onSaveDraft={() => submit('draft')}
        onPost={() => submit('post')}
        onDone={onClose}
        onCanceled={onCanceled}
        closeVariant="danger"
      />

      <Dialog
        open={confirmPostId !== null}
        onOpenChange={(open) => !open && setConfirmPostId(null)}
        title={t('admin.stock.gr.postTitle')}
        description={t('admin.stock.gr.postDescription')}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="md" onClick={() => setConfirmPostId(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              size="md"
              loading={postMut.isPending}
              onClick={() => confirmPostId && postMut.mutate(confirmPostId)}
            >
              {t('admin.stock.postGrAction')}
            </Button>
          </div>
        }
      >
        <span />
      </Dialog>
      <StockSkuPicker
        open={stockPick !== null}
        onOpenChange={(open) => !open && setStockPick(null)}
        adding={stockPick?.replaceKey == null}
        replacingFilled={Boolean(state.lines.find((l) => l.key === stockPick?.replaceKey)?.skuId)}
        takenSkuIds={usedSkuIds}
        remainingLines={remainingLines}
        outletId={state.outletId}
        onConfirm={handlePicked}
      />
    </section>
  )
}
