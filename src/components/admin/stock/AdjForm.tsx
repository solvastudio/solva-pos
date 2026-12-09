import { useMutation } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Button,
  Dialog,
  Field,
  FieldError,
  IconButton,
  Input,
  Plus,
  QTY_INPUT_INVALID,
  QtyInput,
  Segmented,
  Select,
  Trash2,
  useToast,
} from '~/components/ui'
import { lookupStockBarcodeFn } from '~/functions/inventory/stock-read.fn'
import { postAdjFn, previewAdjFn, previewMenuWasteFn, saveAdjDraftFn } from '~/functions/inventory/stock-write.fn'
import { formatMoney, toMoney, type LocaleId } from '~/lib/kernel'
import { businessTypeAllowsFnb, type BusinessType } from '~/modules/identity/shared'
import {
  directionForReason,
  STOCK_ADJUSTMENT_REASONS,
  type StockAdjustmentDirection,
  type StockAdjustmentReason,
} from '~/modules/inventory/shared'
import {
  addMenuLines,
  emptyAdjForm,
  emptyAdjLine,
  setReason,
  toAdjDraftInput,
  type AdjFormLine,
  type AdjFormState,
} from './adj-form-state'
import { BarcodeScanInput } from './BarcodeScanInput'
import { CancelDraftDialog } from './CancelDraftDialog'
import type { AdjPostResultView } from './stock-doc-types'
import {
  addOneScanQty,
  scanMatchesUnit,
  unwrapAction,
  useFormIssues,
  useOutletOptions,
  useSkuOptions,
  useStockErrorToast,
  useStockInvalidate,
  type FormIssue,
} from './stock-shared'

export interface AdjFormProps {
  initial: AdjFormState | null
  draftDocNo?: string | null
  canViewCost: boolean
  businessType: BusinessType
  onDone: () => void
}

function formatSignedMoney(amount: number, locale: LocaleId): string {
  const formatted = formatMoney(toMoney(amount), locale)
  return amount > 0 ? `+${formatted}` : formatted
}

export function AdjForm({ initial, draftDocNo = null, canViewCost, businessType, onDone }: AdjFormProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const translate = t as (k: string, p?: Readonly<Record<string, string>>) => string
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()
  const allSkus = useSkuOptions()
  const stockableSkus = useMemo(() => allSkus.filter((s) => s.productType !== 'MENU_FNB'), [allSkus])
  const menuSkus = useMemo(() => allSkus.filter((s) => s.productType === 'MENU_FNB'), [allSkus])

  const [state, setState] = useState<AdjFormState>(() => initial ?? emptyAdjForm())
  const [previewResult, setPreviewResult] = useState<AdjPostResultView | null>(null)

  const [wasteOpen, setWasteOpen] = useState(false)
  const [wasteMenuSkuId, setWasteMenuSkuId] = useState('')
  const [wastePortions, setWastePortions] = useState('1')
  const [wasteError, setWasteError] = useState<string | null>(null)
  const [docNo, setDocNo] = useState<string | null>(draftDocNo)
  const [cancelOpen, setCancelOpen] = useState(false)

  const updateLine = (key: string, patch: Partial<AdjFormLine>) =>
    setState((cur) => ({
      ...cur,
      lines: cur.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    }))

  const handleScan = async (barcode: string): Promise<string | null> => {
    const match = await lookupStockBarcodeFn({
      data: { barcode, ...(state.outletId ? { outletId: state.outletId } : {}) },
    })
    if (!match) return t('admin.stock.scanUnknown')
    if (!stockableSkus.some((s) => s.skuId === match.skuId)) return t('admin.stock.scanNotInList')
    const matchIdx = state.lines.findIndex(
      (l) => !l.fromMenuSkuId && l.skuId === match.skuId && scanMatchesUnit(l.uomId, match),
    )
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
    const nextLine: AdjFormLine = {
      ...emptyAdjLine(),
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

  const draftPayload = useMemo(() => toAdjDraftInput(state, stockableSkus), [state, stockableSkus])
  const skuLines = state.lines.filter((l) => l.skuId !== '')
  const emptyQtyLine = skuLines.find((l) => l.qty.trim() === '')
  const badQtyLine = state.lines.find((l) => l.qty === QTY_INPUT_INVALID)
  const needsDirection =
    state.reason === 'LAINNYA' && skuLines.some((l) => l.direction === null && l.fromMenuSkuId === null)
  const issues: FormIssue<'outlet' | 'lines' | 'qtyEmpty' | 'qty' | 'direction'>[] = []
  if (state.outletId === '') issues.push({ field: 'outlet', focusId: 'adj-outlet' })
  if (draftPayload.lines.length === 0) issues.push({ field: 'lines', focusId: `adj-sku-${state.lines[0]?.key ?? ''}` })
  if (emptyQtyLine) issues.push({ field: 'qtyEmpty', focusId: `adj-qty-${emptyQtyLine.key}` })
  if (badQtyLine) issues.push({ field: 'qty', focusId: `adj-qty-${badQtyLine.key}` })
  if (needsDirection) issues.push({ field: 'direction', focusId: '' })
  const form = useFormIssues(issues)

  const saveMut = useMutation({
    mutationFn: async () => unwrapAction(await saveAdjDraftFn({ data: toAdjDraftInput(state, stockableSkus) })),
    onSuccess: async (res) => {
      setState((cur) => ({ ...cur, id: res.id }))
      setDocNo(res.docNo)
      toast.show({ tone: 'success', message: t('admin.stock.adj.draftSaved', { docNo: res.docNo }) })
      await invalidate()
    },
    onError: showStockError,
  })

  const preparePostMut = useMutation({
    mutationFn: async () => {
      const saved = unwrapAction(await saveAdjDraftFn({ data: toAdjDraftInput(state, stockableSkus) }))
      const preview = unwrapAction(await previewAdjFn({ data: { id: saved.id } }))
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
    mutationFn: async (id: string) => unwrapAction(await postAdjFn({ data: { id } })),
    onSuccess: async (res) => {
      setPreviewResult(null)
      toast.show({ tone: 'success', message: t('admin.stock.adj.posted', { docNo: res.docNo }) })
      await invalidate()
      onDone()
    },
    onError: (err) => {
      setPreviewResult(null)
      showStockError(err)
    },
  })

  const wasteMut = useMutation({
    mutationFn: async () => previewMenuWasteFn({ data: { menuSkuId: wasteMenuSkuId, portions: wastePortions.trim() } }),
    onSuccess: (res) => {
      if (!res.ok) {
        setWasteError(translate(res.errorKey, res.errorParams))
        return
      }
      setState((cur) => addMenuLines(cur, wasteMenuSkuId, wastePortions.trim(), res.data))
      setWasteOpen(false)
      setWasteError(null)
    },
    onError: showStockError,
  })

  const wasteIssues: FormIssue<'menu' | 'portions'>[] = []
  if (!wasteMenuSkuId) wasteIssues.push({ field: 'menu', focusId: 'adj-waste-menu' })
  if (!wastePortions.trim() || wastePortions === QTY_INPUT_INVALID) {
    wasteIssues.push({ field: 'portions', focusId: 'adj-waste-portions' })
  }
  const wasteForm = useFormIssues(wasteIssues)

  const fixedDir = directionForReason(state.reason)
  const allowWaste = businessTypeAllowsFnb(businessType) && fixedDir !== 'IN'
  const dash = t('common.dash')

  return (
    <section aria-labelledby="adj-form-title" className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <h2 id="adj-form-title" className="text-h3 font-semibold text-ink">
          {t('admin.stock.adj.formTitle')}
        </h2>
        <Button variant="secondary" size="sm" onClick={onDone}>
          {t('common.back')}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Field
          label={t('admin.stock.colOutlet')}
          htmlFor="adj-outlet"
          className="min-w-0"
          error={form.has('outlet') ? t('validation.selectRequired', { field: t('admin.stock.colOutlet') }) : undefined}
        >
          <Select
            id="adj-outlet"
            size="md"
            invalid={form.has('outlet')}
            disabled={state.id !== null}
            options={[
              { value: '', label: t('admin.stock.chooseOutlet') },
              ...outlets.map((o) => ({ value: o.id, label: o.name || o.code })),
            ]}
            value={state.outletId}
            onValueChange={(v) => setState((cur) => ({ ...cur, outletId: v }))}
          />
        </Field>
        <Field label={t('admin.stock.adj.reasonLabel')} htmlFor="adj-reason" className="min-w-0">
          <Select
            id="adj-reason"
            size="md"
            options={STOCK_ADJUSTMENT_REASONS.map((r) => ({
              value: r,
              label: t(`admin.stock.adj.reason.${r}`),
            }))}
            value={state.reason}
            onValueChange={(v) => setState((cur) => setReason(cur, v as StockAdjustmentReason))}
          />
        </Field>
      </div>

      <BarcodeScanInput id="adj-scan" onScan={handleScan} />

      <div className="flex flex-col gap-3">
        <div className="overflow-hidden rounded-control border border-line bg-surface">
          <div className="hidden grid-cols-[minmax(13rem,2.4fr)_minmax(6rem,0.9fr)_minmax(10rem,1.2fr)_2.5rem] items-center gap-3 border-b border-line bg-surface-subtle px-3 py-2 text-label-sm font-semibold text-ink-soft md:grid">
            <span>{t('admin.stock.colItem')}</span>
            <span>{t('admin.stock.gr.colQty')}</span>
            <span>{t('admin.stock.adj.colDirection')}</span>
            <span aria-hidden="true" />
          </div>

          {state.lines.map((line) => {
            const sku = allSkus.find((s) => s.skuId === line.skuId)
            const unitLabel = line.uomCode || sku?.baseUomCode || ''
            const menuSku = line.fromMenuSkuId ? allSkus.find((s) => s.skuId === line.fromMenuSkuId) : undefined
            const dir = line.fromMenuSkuId ? 'OUT' : (fixedDir ?? line.direction)
            const dirLabel =
              dir === 'IN' ? t('admin.stock.adj.dirIn') : dir === 'OUT' ? t('admin.stock.adj.dirOut') : dash

            return (
              <div
                key={line.key}
                className="grid grid-cols-1 gap-3 border-b border-line p-3.5 last:border-b-0 hover:bg-surface-hover/40 md:grid-cols-[minmax(13rem,2.4fr)_minmax(6rem,0.9fr)_minmax(10rem,1.2fr)_2.5rem] md:items-center md:px-3 md:py-2.5"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex items-center justify-between gap-2 md:hidden">
                    <label htmlFor={`adj-sku-${line.key}`} className="text-label-sm font-medium text-ink-soft">
                      {t('admin.stock.colItem')}
                    </label>
                    {unitLabel ? (
                      <span className="rounded-xs border border-line bg-surface-sunken px-1.5 py-0.5 text-caption font-medium text-ink-soft">
                        {t('admin.stock.lineUnit', { uom: unitLabel })}
                      </span>
                    ) : null}
                  </div>
                  <Select
                    id={`adj-sku-${line.key}`}
                    size="md"
                    ariaLabel={t('admin.stock.colItem')}
                    disabled={line.fromMenuSkuId !== null}
                    options={[
                      { value: '', label: t('admin.stock.chooseItem') },
                      ...stockableSkus.map((s) => ({
                        value: s.skuId,
                        label: `${s.skuCode} — ${s.productName}`,
                      })),
                    ]}
                    value={line.skuId}
                    onValueChange={(v) => updateLine(line.key, { skuId: v, uomId: '', uomCode: '' })}
                  />
                  {unitLabel ? (
                    <span className="hidden text-caption text-ink-muted md:inline">
                      {t('admin.stock.lineUnit', { uom: unitLabel })}
                    </span>
                  ) : null}
                  {line.fromMenuSkuId ? (
                    <span className="text-caption text-ink-soft">
                      {t('admin.stock.adj.fromMenu', {
                        menu: menuSku ? menuSku.productName : line.fromMenuSkuId,
                        portions: line.fromMenuPortions ?? '',
                      })}
                    </span>
                  ) : null}
                </div>

                <div className="flex min-w-0 flex-col gap-1">
                  <label htmlFor={`adj-qty-${line.key}`} className="text-label-sm font-medium text-ink-soft md:hidden">
                    {t('admin.stock.gr.colQty')}
                  </label>
                  <QtyInput
                    id={`adj-qty-${line.key}`}
                    ariaLabel={t('admin.stock.gr.colQty')}
                    readOnly={line.fromMenuSkuId !== null}
                    invalid={form.has('qtyEmpty') && line.skuId !== '' && line.qty.trim() === ''}
                    value={line.qty}
                    onChange={(next) => updateLine(line.key, { qty: next })}
                  />
                </div>

                <div className="flex min-w-0 flex-col gap-1">
                  <span className="text-label-sm font-medium text-ink-soft md:hidden">
                    {t('admin.stock.adj.colDirection')}
                  </span>
                  {state.reason === 'LAINNYA' && !line.fromMenuSkuId ? (
                    <Segmented
                      size="sm"
                      className="w-full"
                      ariaLabel={`${t('admin.stock.adj.colDirection')} ${line.key}`}
                      options={[
                        { value: 'IN', label: t('admin.stock.adj.dirIn') },
                        { value: 'OUT', label: t('admin.stock.adj.dirOut') },
                      ]}
                      value={line.direction}
                      onChange={(v) => updateLine(line.key, { direction: v as StockAdjustmentDirection })}
                    />
                  ) : (
                    <span className="flex h-control-md items-center rounded-control border border-line bg-surface-sunken/40 px-3 text-body-sm font-medium text-ink">
                      {dirLabel}
                    </span>
                  )}
                </div>

                <div className="flex justify-end md:justify-center">
                  <IconButton
                    label={t('admin.stock.removeLine')}
                    icon={<Trash2 className="size-4" aria-hidden="true" />}
                    variant="danger-ghost"
                    size="md"
                    disabled={state.lines.length <= 1}
                    onClick={() =>
                      setState((cur) => ({ ...cur, lines: cur.lines.filter((l) => l.key !== line.key) }))
                    }
                  />
                </div>
              </div>
            )
          })}
        </div>

        {form.has('lines') ? <FieldError>{t('admin.stock.err.docNeedsLine')}</FieldError> : null}
        {form.has('qtyEmpty') ? (
          <FieldError>{t('validation.fieldRequired', { field: t('admin.stock.gr.colQty') })}</FieldError>
        ) : null}
        {form.has('direction') ? (
          <FieldError>{t('validation.selectRequired', { field: t('admin.stock.adj.colDirection') })}</FieldError>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<Plus className="size-4" aria-hidden="true" />}
            onClick={() => setState((cur) => ({ ...cur, lines: [...cur.lines, emptyAdjLine()] }))}
          >
            {t('admin.stock.adj.addLine')}
          </Button>
          {allowWaste ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setWasteMenuSkuId(menuSkus[0]?.skuId ?? '')
                setWastePortions('1')
                setWasteError(null)
                wasteForm.reset()
                setWasteOpen(true)
              }}
            >
              {t('admin.stock.adj.wasteMenu')}
            </Button>
          ) : null}
        </div>
      </div>

      <Field label={t('admin.stock.gr.note')} htmlFor="adj-note">
        <Input
          id="adj-note"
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
            {t('admin.stock.adj.postAction')}
          </Button>
        ) : null}
      </div>

      <Dialog
        open={wasteOpen}
        onOpenChange={(open) => !open && setWasteOpen(false)}
        title={t('admin.stock.adj.wasteTitle')}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="md" onClick={() => setWasteOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              size="md"
              loading={wasteMut.isPending}
              onClick={() => wasteForm.guard() && wasteMut.mutate()}
            >
              {t('admin.stock.adj.wasteAdd')}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <Field
            label={t('admin.stock.adj.wasteMenuLabel')}
            htmlFor="adj-waste-menu"
            error={wasteForm.has('menu') ? t('validation.selectRequired', { field: t('admin.stock.adj.wasteMenuLabel') }) : undefined}
          >
            <Select
              id="adj-waste-menu"
              invalid={wasteForm.has('menu')}
              options={[
                { value: '', label: t('admin.stock.chooseItem') },
                ...menuSkus.map((m) => ({ value: m.skuId, label: `${m.skuCode} — ${m.productName}` })),
              ]}
              value={wasteMenuSkuId}
              onValueChange={setWasteMenuSkuId}
            />
          </Field>
          <Field
            label={t('admin.stock.adj.wastePortions')}
            htmlFor="adj-waste-portions"
            error={
              wasteForm.has('portions') && wastePortions !== QTY_INPUT_INVALID
                ? t('validation.fieldRequired', { field: t('admin.stock.adj.wastePortions') })
                : undefined
            }
          >
            <QtyInput
              id="adj-waste-portions"
              invalid={wasteForm.has('portions')}
              value={wastePortions}
              onChange={setWastePortions}
            />
          </Field>
          {wasteError ? (
            <p role="alert" className="text-body-sm text-danger-ink">
              {wasteError}
            </p>
          ) : null}
        </div>
      </Dialog>

      <Dialog
        open={previewResult !== null}
        onOpenChange={(open) => !open && setPreviewResult(null)}
        title={t('admin.stock.adj.postTitle')}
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
              {t('admin.stock.adj.postAction')}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-2 text-body-sm">
          {canViewCost && previewResult?.totalValueDelta !== null && previewResult?.totalValueDelta !== undefined ? (
            <div className="flex justify-between">
              <span>{t('admin.stock.adj.valueImpact')}</span>
              <span className="font-mono font-semibold tabular-nums">
                {formatSignedMoney(previewResult.totalValueDelta, locale)}
              </span>
            </div>
          ) : null}
        </div>
      </Dialog>
      {state.id ? (
        <CancelDraftDialog
          open={cancelOpen}
          kind="ADJ"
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
