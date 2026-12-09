import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Button,
  Checkbox,
  DateInput,
  Dialog,
  Field,
  FieldError,
  IconButton,
  Input,
  MoneyInput,
  Plus,
  Segmented,
  Select,
  Switch,
  Trash2,
  useToast,
} from '~/components/ui'
import { getGrOutletContextFn, listSuppliersFn, lookupStockBarcodeFn } from '~/functions/inventory/stock-read.fn'
import { postGrFn, saveGrDraftFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { formatMoney, formatQtyText, toMoney, type LocaleId } from '~/lib/kernel'
import type { GrCostLineResult } from '~/modules/inventory/shared'
import { BarcodeScanInput } from './BarcodeScanInput'
import { CancelDraftDialog } from './CancelDraftDialog'
import {
  DiscountField,
  GR_TABLE_COLS_NO_COST,
  GR_TABLE_COLS_WITH_COST,
  GrLineEditor,
} from './GrLineEditor'
import {
  duplicateLineNumbers,
  emptyGrCharge,
  emptyGrForm,
  emptyGrLine,
  grPpnTriggerKey,
  validateGrForm,
  type GrFormErrorField,
  previewGrCosts,
  suggestGrFormPpn,
  toGrDraftInput,
  type GrFormCharge,
  type GrFormLine,
  type GrFormState,
} from './gr-form-state'
import {
  addOneScanQty,
  scanMatchesUnit,
  unwrapAction,
  useOutletOptions,
  useSkuOptions,
  useStockErrorToast,
  useStockInvalidate,
} from './stock-shared'

export interface GrFormProps {
  /** Existing draft to edit, or null for a new GR. */
  initial: GrFormState | null
  draftDocNo?: string | null
  copyNotice?: 'supplierCleared' | null
  canViewCost?: boolean
  onDone: () => void
}

interface GrWarningItem {
  readonly key: string
  readonly params: Readonly<Record<string, string>>
}

export function GrForm({ initial, draftDocNo = null, copyNotice = null, canViewCost = false, onDone }: GrFormProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const translate = t as (k: string, p?: Readonly<Record<string, string>>) => string
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()
  const skus = useSkuOptions({ stockableOnly: true })
  const suppliersQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'suppliers', false],
    queryFn: () => listSuppliersFn({ data: {} }),
  })

  const [state, setState] = useState<GrFormState>(() => initial ?? emptyGrForm())
  const [warnings, setWarnings] = useState<readonly GrWarningItem[]>([])
  const [confirmPostId, setConfirmPostId] = useState<string | null>(null)
  const [docNo, setDocNo] = useState<string | null>(draftDocNo)
  const [cancelOpen, setCancelOpen] = useState(false)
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
    () => (supplierIsPkp ? suggestGrFormPpn(state, { isPkp, taxableBySku, rate: ppnRate }) : 0),
    [supplierIsPkp, state, isPkp, taxableBySku, ppnRate],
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

  const handleScan = async (barcode: string): Promise<string | null> => {
    const match = await lookupStockBarcodeFn({ data: { barcode, ...(state.outletId ? { outletId: state.outletId } : {}) } })
    if (!match) return t('admin.stock.scanUnknown')
    if (!skus.some((s) => s.skuId === match.skuId)) return t('admin.stock.scanNotInList')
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

  const saveDraftPayload = () =>
    toGrDraftInput({ ...state, supplierId: effectiveSupplierId }, skus)

  const saveMut = useMutation({
    mutationFn: async () => unwrapAction(await saveGrDraftFn({ data: saveDraftPayload() })),
    onSuccess: async (res) => {
      setState((cur) => ({ ...cur, id: res.id, supplierId: cur.supplierId || effectiveSupplierId }))
      setDocNo(res.docNo)
      setWarnings(res.warnings)
      toast.show({ tone: 'success', message: t('admin.stock.gr.draftSaved', { docNo: res.docNo }) })
      await invalidate()
    },
    onError: showStockError,
  })

  const preparePostMut = useMutation({
    mutationFn: async () => unwrapAction(await saveGrDraftFn({ data: saveDraftPayload() })),
    onSuccess: (res) => {
      setState((cur) => ({ ...cur, id: res.id, supplierId: cur.supplierId || effectiveSupplierId }))
      setDocNo(res.docNo)
      setWarnings(res.warnings)
      setConfirmPostId(res.id)
    },
    onError: showStockError,
  })

  const postMut = useMutation({
    mutationFn: async (id: string) => unwrapAction(await postGrFn({ data: { id } })),
    onSuccess: async (res) => {
      setConfirmPostId(null)
      toast.show({ tone: 'success', message: t('admin.stock.grPosted', { docNo: res.docNo }) })
      await invalidate()
      onDone()
    },
    onError: (err) => {
      setConfirmPostId(null)
      showStockError(err)
    },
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

  const dash = t('common.dash')
  const fmt = (n: number) => formatMoney(toMoney(n), locale)

  return (
    <section aria-labelledby="gr-form-title" className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <h2 id="gr-form-title" className="text-h3 font-semibold text-ink">
          {t('admin.stock.grFormTitle')}
        </h2>
        <Button variant="secondary" size="sm" onClick={onDone}>
          {t('common.back')}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-start">
        <Field
          label={t('admin.stock.colOutlet')}
          htmlFor="gr-outlet"
          className="min-w-0 md:col-span-3"
          error={hasIssue('outlet') ? t('validation.selectRequired', { field: t('admin.stock.colOutlet') }) : undefined}
        >
          <Select
            id="gr-outlet"
            size="md"
            invalid={hasIssue('outlet')}
            disabled={state.id !== null}
            options={[
              { value: '', label: t('admin.stock.chooseOutlet') },
              ...outlets.map((o) => ({ value: o.id, label: o.name || o.code })),
            ]}
            value={state.outletId}
            onValueChange={(v) => updateState((s) => ({ ...s, outletId: v }))}
          />
        </Field>
        <Field
          label={t('admin.stock.gr.supplier')}
          htmlFor="gr-supplier"
          className="min-w-0 md:col-span-3"
          error={hasIssue('supplier') ? t('validation.selectRequired', { field: t('admin.stock.gr.supplier') }) : undefined}
        >
          <Select
            id="gr-supplier"
            size="md"
            invalid={hasIssue('supplier')}
            options={[
              ...(copyNotice === 'supplierCleared' ? [{ value: '', label: t('admin.stock.chooseItem') }] : []),
              ...suppliers.map((s) => ({ value: s.id, label: s.name })),
            ]}
            value={effectiveSupplierId}
            onValueChange={(v) => updateState((s) => ({ ...s, supplierId: v }))}
          />
          {copyNotice === 'supplierCleared' && state.supplierId === '' ? (
            <p className="text-caption text-warning-ink" role="status">
              {t('admin.stock.copy.supplierCleared')}
            </p>
          ) : null}
        </Field>
        <div className="flex min-w-0 flex-col gap-2 md:col-span-3">
          {state.noInvoice ? (
            <Field
              label={t('admin.stock.gr.noInvoiceReason')}
              htmlFor="gr-no-inv-reason"
              error={
                hasIssue('noInvoiceReason')
                  ? t('validation.fieldRequired', { field: t('admin.stock.gr.noInvoiceReason') })
                  : undefined
              }
            >
              <Input
                id="gr-no-inv-reason"
                controlSize="md"
                invalid={hasIssue('noInvoiceReason')}
                className="w-full"
                maxLength={200}
                value={state.noInvoiceReason}
                onChange={(e) => updateState((s) => ({ ...s, noInvoiceReason: e.target.value }))}
              />
            </Field>
          ) : (
            <Field
              label={t('admin.stock.gr.invoiceNo')}
              htmlFor="gr-inv-no"
              error={hasIssue('supplierRef') ? t('admin.stock.err.invoiceRefRequired') : undefined}
            >
              <Input
                id="gr-inv-no"
                controlSize="md"
                invalid={hasIssue('supplierRef')}
                className="w-full"
                maxLength={60}
                value={state.supplierRef}
                onChange={(e) => updateState((s) => ({ ...s, supplierRef: e.target.value }))}
              />
            </Field>
          )}
          <Checkbox
            id="gr-no-invoice"
            label={t('admin.stock.gr.noInvoice')}
            checked={state.noInvoice}
            onCheckedChange={(checked) => updateState((s) => ({ ...s, noInvoice: checked }))}
            className="min-h-0"
          />
        </div>
        <Field label={t('admin.stock.gr.invoiceDate')} htmlFor="gr-inv-date" className="min-w-0 md:col-span-3">
          <DateInput
            id="gr-inv-date"
            className="w-full"
            value={state.supplierInvoiceDate}
            onChange={(v) => updateState((s) => ({ ...s, supplierInvoiceDate: v }))}
          />
          {outletToday !== '' && state.supplierInvoiceDate > outletToday ? (
            <p className="text-caption text-warning-ink" role="status">
              {t('admin.stock.gr.invoiceDateFuture')}
            </p>
          ) : null}
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4">
        <Field label={t('admin.stock.gr.note')} htmlFor="gr-note" className="min-w-0">
          <Input
            id="gr-note"
            controlSize="md"
            className="w-full"
            maxLength={500}
            value={state.note}
            onChange={(e) => updateState((s) => ({ ...s, note: e.target.value }))}
          />
        </Field>
      </div>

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
                skus={skus}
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
          <BarcodeScanInput id="gr-scan" className="min-w-0 flex-1" onScan={handleScan} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 border-t border-line pt-4 md:grid-cols-2 md:items-start">
        <div className="min-w-0">
          <DiscountField
            label={t('admin.stock.gr.docDiscount')}
            kind={state.docDiscountKind}
            pct={state.docDiscountPct}
            nominal={state.docDiscountInput}
            amountText={
              state.docDiscountKind !== 'NONE' && preview.ok ? fmt(preview.typedDocDiscountAmount) : null
            }
            onKindChange={(v) => updateState((s) => ({ ...s, docDiscountKind: v }))}
            onPctChange={(v) => updateState((s) => ({ ...s, docDiscountPct: v }))}
            onNominalChange={(v) => updateState((s) => ({ ...s, docDiscountInput: v }))}
          />
        </div>

        <div className="flex flex-col gap-2.5 rounded-control border border-line/80 bg-surface-subtle/50 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-label font-medium text-ink">{t('admin.stock.gr.charges')}</span>
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<Plus className="size-4" aria-hidden="true" />}
              disabled={state.charges.length >= 20}
              onClick={() => updateState((s) => ({ ...s, charges: [...s.charges, emptyGrCharge()] }))}
            >
              {t('admin.stock.gr.addCharge')}
            </Button>
          </div>
          {state.charges.map((ch) => (
            <div key={ch.key} className="grid grid-cols-1 gap-2 md:grid-cols-[2fr_1fr_auto] md:items-center">
              <Input
                controlSize="md"
                className="w-full"
                aria-label={t('admin.stock.gr.chargeLabel')}
                placeholder={t('admin.stock.gr.chargeLabel')}
                maxLength={60}
                value={ch.label}
                onChange={(e) => updateCharge(ch.key, { label: e.target.value })}
              />
              <MoneyInput
                ariaLabel={t('admin.stock.gr.charges')}
                value={ch.amount}
                onChange={(val) => updateCharge(ch.key, { amount: val })}
              />
              <IconButton
                label={t('admin.stock.removeLine')}
                icon={<Trash2 className="size-4" aria-hidden="true" />}
                variant="danger-ghost"
                size="md"
                onClick={() =>
                  updateState((s) => ({ ...s, charges: s.charges.filter((c) => c.key !== ch.key) }))
                }
              />
            </div>
          ))}
        </div>

        {supplierIsPkp || (state.ppnAmount ?? 0) !== 0 || state.pricesIncludePpn ? (
          <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
            <Field
              label={t('admin.stock.gr.ppnAmount')}
              htmlFor="gr-ppn"
              className="min-w-0 sm:w-56 sm:shrink-0"
              hint={
                supplierIsPkp && ppnRate !== null && suggestedPpn !== null && (state.ppnAmount ?? 0) === suggestedPpn
                  ? t('admin.stock.gr.ppnSuggested', { rate: formatQtyText(ppnRate, locale) })
                  : undefined
              }
            >
              <MoneyInput
                id="gr-ppn"
                value={state.ppnAmount}
                onChange={(val) => updateState((s) => ({ ...s, ppnAmount: val }))}
              />
            </Field>
            {supplierIsPkp || state.pricesIncludePpn ? (
              <div className="flex min-w-0 flex-col gap-1.5">
                {/* Invisible copy of the PPN field label keeps the switch centred on the input beside it. */}
                <span aria-hidden="true" className="invisible hidden text-label font-medium sm:block">
                  {t('admin.stock.gr.ppnAmount')}
                </span>
                <div className="flex items-center sm:h-control-md">
                  <Switch
                    id="gr-prices-include-ppn"
                    label={t('admin.stock.gr.pricesIncludePpn')}
                    checked={state.pricesIncludePpn}
                    disabled={ppnRate === null && !state.pricesIncludePpn}
                    onCheckedChange={(v) => updateState((s) => ({ ...s, pricesIncludePpn: v }))}
                  />
                </div>
                {ppnSwitchHint ? <p className="text-caption text-ink-soft">{ppnSwitchHint}</p> : null}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="hidden md:block" />
        )}

        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-label font-medium text-ink">{t('admin.stock.gr.allocMode')}</span>
          <Segmented
            size="sm"
            className="w-full"
            ariaLabel={t('admin.stock.gr.allocMode')}
            options={[
              { value: 'AUTO', label: t('admin.stock.gr.allocAuto') },
              { value: 'MANUAL', label: t('admin.stock.gr.allocManual') },
            ]}
            value={state.allocMode}
            onChange={(v) => updateState((s) => ({ ...s, allocMode: v as 'AUTO' | 'MANUAL' }))}
          />
        </div>
      </div>

      {isPkp ? (
        <p role="status" className="rounded-control bg-info-soft p-3 text-body-sm text-info-ink">
          {t('admin.stock.gr.pkpNotice')}
        </p>
      ) : null}

      <div className="rounded-control border border-line bg-surface-sunken/50 p-4 text-body-sm">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 md:grid-cols-5">
          <div>
            <dt className="text-caption text-ink-soft">{t('admin.stock.gr.sumGross')}</dt>
            <dd className="mt-0.5 font-mono font-medium tabular-nums text-ink">
              {preview.ok ? fmt(preview.result.grossTotal) : dash}
            </dd>
          </div>
          <div>
            <dt className="text-caption text-ink-soft">{t('admin.stock.gr.sumDiscount')}</dt>
            <dd className="mt-0.5 font-mono font-medium tabular-nums text-ink">
              {preview.ok ? fmt(preview.result.lineDiscountTotal + preview.result.docDiscountAmount) : dash}
            </dd>
          </div>
          <div>
            <dt className="text-caption text-ink-soft">{t('admin.stock.gr.sumCharges')}</dt>
            <dd className="mt-0.5 font-mono font-medium tabular-nums text-ink">
              {preview.ok ? fmt(preview.result.chargesTotal) : dash}
            </dd>
          </div>
          <div>
            <dt className="text-caption text-ink-soft">{t('admin.stock.gr.sumPpn')}</dt>
            <dd className="mt-0.5 font-mono font-medium tabular-nums text-ink">
              {preview.ok ? fmt(preview.result.ppnAmount) : dash}
            </dd>
          </div>
          <div>
            <dt className="text-caption font-medium text-ink-soft">{t('admin.stock.gr.sumInvoice')}</dt>
            <dd className="mt-0.5 font-mono text-title font-bold tabular-nums text-ink">
              {preview.ok ? fmt(preview.result.invoiceTotal) : dash}
            </dd>
          </div>
        </dl>

        {state.allocMode === 'MANUAL' && preview.ok ? (
          <div className="mt-3 flex flex-wrap gap-4 border-t border-line pt-2.5 text-caption">
            <span className={manualDocRemain !== 0 ? 'text-danger-ink' : 'text-ink-soft'}>
              {`${t('admin.stock.gr.colAllocDiscount')} — ${t('admin.stock.gr.allocRemaining', { amount: fmt(manualDocRemain) })}`}
            </span>
            <span className={manualChargeRemain !== 0 ? 'text-danger-ink' : 'text-ink-soft'}>
              {`${t('admin.stock.gr.colAllocCharge')} — ${t('admin.stock.gr.allocRemaining', { amount: fmt(manualChargeRemain) })}`}
            </span>
          </div>
        ) : null}

        {!preview.ok && preview.errorKey ? (
          <p role="alert" className="mt-2 text-body-sm text-danger-ink">
            {translate(preview.errorKey)}
          </p>
        ) : null}
      </div>

      {warnings.map((w, idx) => (
        <div
          key={idx}
          role="status"
          className="rounded-control border border-warning-line bg-warning-soft p-3 text-body-sm text-warning-ink"
        >
          {translate(w.key, w.params)}
        </div>
      ))}

      <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
        <Button variant="danger" size="md" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        {state.id ? (
          <Button variant="secondary" size="md" onClick={() => setCancelOpen(true)}>
            {t('admin.stock.cancel.button')}
          </Button>
        ) : null}
        <Button variant="secondary" size="md" loading={saveMut.isPending} onClick={() => submit('draft')}>
          {t('admin.stock.gr.saveDraft')}
        </Button>
        {/* A new document is saved as a draft before it can be posted (DESIGN SCR-A06). */}
        {state.id ? (
          <Button
            variant="primary"
            size="md"
            loading={preparePostMut.isPending || postMut.isPending}
            onClick={() => submit('post')}
          >
            {t('admin.stock.postGrAction')}
          </Button>
        ) : null}
      </div>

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
      {state.id ? (
        <CancelDraftDialog
          open={cancelOpen}
          kind="GR"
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
