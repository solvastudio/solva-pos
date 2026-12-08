import { useMutation, useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Button,
  Checkbox,
  Dialog,
  Field,
  IconButton,
  Input,
  MoneyInput,
  Segmented,
  Select,
  Trash2,
  useToast,
} from '~/components/ui'
import { getGrOutletContextFn, listSuppliersFn, lookupStockBarcodeFn } from '~/functions/inventory/stock-read.fn'
import { postGrFn, saveGrDraftFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { formatMoney, toMoney, type LocaleId } from '~/lib/kernel'
import type { GrCostLineResult } from '~/modules/inventory/shared'
import { BarcodeScanInput } from './BarcodeScanInput'
import {
  emptyGrCharge,
  emptyGrForm,
  emptyGrLine,
  previewGrCosts,
  toGrDraftInput,
  type DiscountKind,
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
  canViewCost?: boolean
  onDone: () => void
}

interface GrWarningItem {
  readonly key: string
  readonly params: Readonly<Record<string, string>>
}

export function GrForm({ initial, canViewCost = false, onDone }: GrFormProps) {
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

  const suppliers = suppliersQuery.data ?? []
  const defaultSupplierId = (suppliers.find((s) => s.isSystem) ?? suppliers[0])?.id ?? ''
  const effectiveSupplierId = state.supplierId || defaultSupplierId

  const ctxQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'gr-outlet', state.outletId],
    queryFn: () => getGrOutletContextFn({ data: { outletId: state.outletId } }),
    enabled: state.outletId !== '',
  })
  const isPkp = ctxQuery.data?.isPkp ?? false

  const taxableBySku = useMemo(
    () => new Map(skus.map((s) => [s.skuId, s.taxable ?? true])),
    [skus],
  )
  const preview = useMemo(
    () => previewGrCosts(state, { isPkp, taxableBySku }),
    [state, isPkp, taxableBySku],
  )

  const updateState = (updater: (cur: GrFormState) => GrFormState) => {
    setWarnings([])
    setState(updater)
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
      setState((cur) => ({
        ...cur,
        lines: cur.lines.map((l, i) =>
          i === matchIdx ? { ...l, uomId: match.uomId, uomCode: match.uomCode, qty: nextQty } : l,
        ),
      }))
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
    setState((cur) => ({
      ...cur,
      lines: emptyIdx !== -1 ? cur.lines.map((l, i) => (i === emptyIdx ? nextLine : l)) : [...cur.lines, nextLine],
    }))
    return null
  }

  const saveDraftPayload = () =>
    toGrDraftInput({ ...state, supplierId: effectiveSupplierId }, skus)

  const saveMut = useMutation({
    mutationFn: async () => unwrapAction(await saveGrDraftFn({ data: saveDraftPayload() })),
    onSuccess: async (res) => {
      setState((cur) => ({ ...cur, id: res.id, supplierId: cur.supplierId || effectiveSupplierId }))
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

  const canSave = state.outletId !== '' && effectiveSupplierId !== '' && state.lines.some((l) => l.skuId !== '')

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
    return preview.result.docDiscountAmount - sum
  }, [preview, state.lines])

  const manualChargeRemain = useMemo(() => {
    const chargesTotal = state.charges
      .filter((c) => c.label.trim() !== '' || c.amount !== null)
      .reduce((a, c) => a + (c.amount ?? 0), 0)
    const sum = state.lines.filter((l) => l.skuId !== '').reduce((a, l) => a + (l.manualChargeAlloc ?? 0), 0)
    return chargesTotal - sum
  }, [state.charges, state.lines])

  const discountOptions = [
    { value: 'NONE', label: t('admin.stock.gr.discountNone') },
    { value: 'PERCENT', label: '%' },
    { value: 'NOMINAL', label: t('common.currencyPrefix') },
  ]

  const dash = t('common.dash')
  const fmt = (n: number) => formatMoney(toMoney(n), locale)

  return (
    <section aria-labelledby="gr-form-title" className="flex flex-col gap-5 rounded-card border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="gr-form-title" className="text-h3 font-semibold text-ink">
          {t('admin.stock.grFormTitle')}
        </h2>
        <Button variant="ghost" size="sm" onClick={onDone}>
          {t('common.back')}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Field label={t('admin.stock.colOutlet')} htmlFor="gr-outlet">
          <Select
            id="gr-outlet"
            disabled={state.id !== null}
            options={[
              { value: '', label: t('admin.stock.chooseOutlet') },
              ...outlets.map((o) => ({ value: o.id, label: o.name || o.code })),
            ]}
            value={state.outletId}
            onValueChange={(v) => updateState((s) => ({ ...s, outletId: v }))}
          />
        </Field>
        <Field label={t('admin.stock.gr.supplier')} htmlFor="gr-supplier">
          <Select
            id="gr-supplier"
            options={suppliers.map((s) => ({ value: s.id, label: s.name }))}
            value={effectiveSupplierId}
            onValueChange={(v) => updateState((s) => ({ ...s, supplierId: v }))}
          />
        </Field>
        <Field label={t('admin.stock.gr.invoiceDate')} htmlFor="gr-inv-date">
          <Input
            id="gr-inv-date"
            type="date"
            value={state.supplierInvoiceDate}
            onChange={(e) => updateState((s) => ({ ...s, supplierInvoiceDate: e.target.value }))}
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="flex flex-col justify-end">
          <Checkbox
            id="gr-no-invoice"
            label={t('admin.stock.gr.noInvoice')}
            checked={state.noInvoice}
            onCheckedChange={(checked) => updateState((s) => ({ ...s, noInvoice: checked }))}
          />
        </div>
        {state.noInvoice ? (
          <Field label={t('admin.stock.gr.noInvoiceReason')} htmlFor="gr-no-inv-reason">
            <Input
              id="gr-no-inv-reason"
              maxLength={200}
              value={state.noInvoiceReason}
              onChange={(e) => updateState((s) => ({ ...s, noInvoiceReason: e.target.value }))}
            />
          </Field>
        ) : (
          <Field label={t('admin.stock.gr.invoiceNo')} htmlFor="gr-inv-no">
            <Input
              id="gr-inv-no"
              maxLength={60}
              value={state.supplierRef}
              onChange={(e) => updateState((s) => ({ ...s, supplierRef: e.target.value }))}
            />
          </Field>
        )}
        <Field label={t('admin.stock.gr.note')} htmlFor="gr-note">
          <Input
            id="gr-note"
            maxLength={500}
            value={state.note}
            onChange={(e) => updateState((s) => ({ ...s, note: e.target.value }))}
          />
        </Field>
      </div>

      <BarcodeScanInput id="gr-scan" onScan={handleScan} />

      <div className="flex flex-col gap-3">
        {state.lines.map((line) => {
          const sku = skus.find((s) => s.skuId === line.skuId)
          const unitLabel = line.uomCode || sku?.baseUomCode || ''
          const pLine = previewLinesByKey.get(line.key)
          return (
            <div
              key={line.key}
              className="flex flex-col gap-3 rounded-control border border-line bg-surface-sunken/40 p-3"
            >
              <div className="grid grid-cols-1 gap-3 md:grid-cols-[2fr_1fr_1fr_auto]">
                <Field label={t('admin.stock.colItem')} htmlFor={`gr-sku-${line.key}`}>
                  <Select
                    id={`gr-sku-${line.key}`}
                    options={[
                      { value: '', label: t('admin.stock.chooseItem') },
                      ...skus.map((s) => ({ value: s.skuId, label: `${s.skuCode} — ${s.productName}` })),
                    ]}
                    value={line.skuId}
                    onValueChange={(v) =>
                      updateLine(line.key, { skuId: v, uomId: '', uomCode: '', taxable: null })
                    }
                  />
                  {unitLabel ? (
                    <span className="mt-1 text-caption text-ink-muted">
                      {t('admin.stock.lineUnit', { uom: unitLabel })}
                    </span>
                  ) : null}
                </Field>
                <Field label={t('admin.stock.gr.colQty')} htmlFor={`gr-qty-${line.key}`}>
                  <Input
                    id={`gr-qty-${line.key}`}
                    inputMode="decimal"
                    value={line.qty}
                    onChange={(e) => updateLine(line.key, { qty: e.target.value })}
                  />
                </Field>
                <Field label={t('admin.stock.gr.colBonus')} htmlFor={`gr-bonus-${line.key}`}>
                  <Input
                    id={`gr-bonus-${line.key}`}
                    inputMode="decimal"
                    value={line.qtyBonus}
                    onChange={(e) => updateLine(line.key, { qtyBonus: e.target.value })}
                  />
                </Field>
                <div className="flex items-end">
                  <IconButton
                    label={t('admin.stock.removeLine')}
                    icon={<Trash2 className="size-4" aria-hidden="true" />}
                    variant="danger-ghost"
                    disabled={state.lines.length <= 1}
                    onClick={() =>
                      updateState((s) => ({ ...s, lines: s.lines.filter((l) => l.key !== line.key) }))
                    }
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                <div className="flex flex-col gap-1.5">
                  <span className="text-label font-medium text-ink">{t('admin.stock.gr.colGross')}</span>
                  <div className="flex items-center gap-2">
                    <Segmented
                      size="sm"
                      ariaLabel={t('admin.stock.gr.colGross')}
                      options={[
                        { value: 'UNIT', label: t('admin.stock.gr.priceUnit') },
                        { value: 'TOTAL', label: t('admin.stock.gr.priceTotal') },
                      ]}
                      value={line.priceMode}
                      onChange={(v) => updateLine(line.key, { priceMode: v as 'UNIT' | 'TOTAL' })}
                    />
                    <MoneyInput
                      ariaLabel={line.priceMode === 'UNIT' ? t('admin.stock.gr.priceUnit') : t('admin.stock.gr.priceTotal')}
                      value={line.priceMode === 'UNIT' ? line.unitCost : line.lineValue}
                      onChange={(val) =>
                        updateLine(
                          line.key,
                          line.priceMode === 'UNIT' ? { unitCost: val } : { lineValue: val },
                        )
                      }
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-label font-medium text-ink">{t('admin.stock.gr.colDiscount')}</span>
                  <div className="flex items-center gap-2">
                    <Segmented
                      size="sm"
                      ariaLabel={t('admin.stock.gr.colDiscount')}
                      options={discountOptions}
                      value={line.discountKind}
                      onChange={(v) => updateLine(line.key, { discountKind: v as DiscountKind })}
                    />
                    {line.discountKind === 'PERCENT' ? (
                      <Input
                        aria-label={`${t('admin.stock.gr.colDiscount')} %`}
                        inputMode="decimal"
                        value={line.discountPct}
                        onChange={(e) => updateLine(line.key, { discountPct: e.target.value })}
                      />
                    ) : null}
                    {line.discountKind === 'NOMINAL' ? (
                      <MoneyInput
                        ariaLabel={`${t('admin.stock.gr.colDiscount')} ${t('common.currencyPrefix')}`}
                        value={line.discountInput}
                        onChange={(val) => updateLine(line.key, { discountInput: val })}
                      />
                    ) : null}
                  </div>
                </div>

                <div className="flex items-end">
                  <Checkbox
                    id={`gr-tax-${line.key}`}
                    label={t('admin.stock.gr.colTaxable')}
                    checked={line.taxable ?? (sku?.taxable ?? true)}
                    onCheckedChange={(checked) => updateLine(line.key, { taxable: checked })}
                  />
                </div>

                <div className="flex flex-wrap items-end justify-between gap-4 text-body-sm">
                  <div>
                    <span className="block text-caption text-ink-soft">{t('admin.stock.gr.colNet')}</span>
                    <span className="font-mono font-medium tabular-nums">
                      {pLine ? fmt(pLine.lineNet) : dash}
                    </span>
                  </div>
                  {canViewCost ? (
                    <div>
                      <span className="block text-caption text-ink-soft">{t('admin.stock.gr.colCost')}</span>
                      <span className="font-mono font-medium tabular-nums">
                        {pLine ? fmt(pLine.costValue) : dash}
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>

              {state.allocMode === 'MANUAL' ? (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <Field label={t('admin.stock.gr.colAllocDiscount')} htmlFor={`gr-alloc-d-${line.key}`}>
                    <MoneyInput
                      id={`gr-alloc-d-${line.key}`}
                      value={line.manualDocDiscountAlloc}
                      onChange={(val) => updateLine(line.key, { manualDocDiscountAlloc: val })}
                    />
                  </Field>
                  <Field label={t('admin.stock.gr.colAllocCharge')} htmlFor={`gr-alloc-c-${line.key}`}>
                    <MoneyInput
                      id={`gr-alloc-c-${line.key}`}
                      value={line.manualChargeAlloc}
                      onChange={(val) => updateLine(line.key, { manualChargeAlloc: val })}
                    />
                  </Field>
                </div>
              ) : null}
            </div>
          )
        })}

        <div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => updateState((s) => ({ ...s, lines: [...s.lines, emptyGrLine()] }))}
          >
            {t('admin.stock.addLine')}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 border-t border-line pt-4 md:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <span className="text-label font-medium text-ink">{t('admin.stock.gr.docDiscount')}</span>
          <div className="flex items-center gap-2">
            <Segmented
              size="sm"
              ariaLabel={t('admin.stock.gr.docDiscount')}
              options={discountOptions}
              value={state.docDiscountKind}
              onChange={(v) => updateState((s) => ({ ...s, docDiscountKind: v as DiscountKind }))}
            />
            {state.docDiscountKind === 'PERCENT' ? (
              <Input
                aria-label={`${t('admin.stock.gr.docDiscount')} %`}
                inputMode="decimal"
                value={state.docDiscountPct}
                onChange={(e) => updateState((s) => ({ ...s, docDiscountPct: e.target.value }))}
              />
            ) : null}
            {state.docDiscountKind === 'NOMINAL' ? (
              <MoneyInput
                ariaLabel={`${t('admin.stock.gr.docDiscount')} ${t('common.currencyPrefix')}`}
                value={state.docDiscountInput}
                onChange={(val) => updateState((s) => ({ ...s, docDiscountInput: val }))}
              />
            ) : null}
          </div>
        </div>

        <Field label={t('admin.stock.gr.ppnAmount')} htmlFor="gr-ppn">
          <MoneyInput
            id="gr-ppn"
            value={state.ppnAmount}
            onChange={(val) => updateState((s) => ({ ...s, ppnAmount: val }))}
          />
        </Field>

        <div className="flex flex-col gap-1.5">
          <span className="text-label font-medium text-ink">{t('admin.stock.gr.allocMode')}</span>
          <Segmented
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

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-label font-medium text-ink">{t('admin.stock.gr.charges')}</span>
          <Button
            variant="secondary"
            size="sm"
            disabled={state.charges.length >= 20}
            onClick={() => updateState((s) => ({ ...s, charges: [...s.charges, emptyGrCharge()] }))}
          >
            {t('admin.stock.gr.addCharge')}
          </Button>
        </div>
        {state.charges.map((ch) => (
          <div key={ch.key} className="grid grid-cols-1 gap-2 md:grid-cols-[2fr_1fr_auto]">
            <Input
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
              onClick={() =>
                updateState((s) => ({ ...s, charges: s.charges.filter((c) => c.key !== ch.key) }))
              }
            />
          </div>
        ))}
      </div>

      {isPkp ? (
        <p role="status" className="rounded-control bg-info-soft p-3 text-body-sm text-info-ink">
          {t('admin.stock.gr.pkpNotice')}
        </p>
      ) : null}

      <div className="rounded-control border border-line bg-surface-sunken/50 p-3 text-body-sm">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 md:grid-cols-5">
          <div>
            <dt className="text-caption text-ink-soft">{t('admin.stock.gr.sumGross')}</dt>
            <dd className="font-mono tabular-nums">{preview.ok ? fmt(preview.result.grossTotal) : dash}</dd>
          </div>
          <div>
            <dt className="text-caption text-ink-soft">{t('admin.stock.gr.sumDiscount')}</dt>
            <dd className="font-mono tabular-nums">
              {preview.ok ? fmt(preview.result.lineDiscountTotal + preview.result.docDiscountAmount) : dash}
            </dd>
          </div>
          <div>
            <dt className="text-caption text-ink-soft">{t('admin.stock.gr.sumCharges')}</dt>
            <dd className="font-mono tabular-nums">{preview.ok ? fmt(preview.result.chargesTotal) : dash}</dd>
          </div>
          <div>
            <dt className="text-caption text-ink-soft">{t('admin.stock.gr.sumPpn')}</dt>
            <dd className="font-mono tabular-nums">{preview.ok ? fmt(preview.result.ppnAmount) : dash}</dd>
          </div>
          <div>
            <dt className="text-caption text-ink-soft">{t('admin.stock.gr.sumInvoice')}</dt>
            <dd className="font-mono font-semibold tabular-nums">
              {preview.ok ? fmt(preview.result.invoiceTotal) : dash}
            </dd>
          </div>
        </dl>

        {state.allocMode === 'MANUAL' && preview.ok ? (
          <div className="mt-2 flex flex-wrap gap-4 border-t border-line pt-2 text-caption">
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

      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" size="md" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button
          variant="secondary"
          size="md"
          disabled={!canSave}
          loading={saveMut.isPending}
          onClick={() => saveMut.mutate()}
        >
          {t('admin.stock.gr.saveDraft')}
        </Button>
        <Button
          variant="primary"
          size="md"
          disabled={!canSave}
          loading={preparePostMut.isPending || postMut.isPending}
          onClick={() => preparePostMut.mutate()}
        >
          {t('admin.stock.postGrAction')}
        </Button>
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
    </section>
  )
}
