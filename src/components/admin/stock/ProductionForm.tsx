import { useMutation, useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { outletOptionLabel } from '~/components/admin/outlet-option-label'
import { DirtyBlocker } from '~/components/admin/DirtyBlocker'
import {
  Button,
  Dialog,
  Field,
  FieldError,
  IconButton,
  Input,
  Plus,
  isPositiveQty,
  QtyInput,
  Select,
  Trash2,
  useToast,
} from '~/components/ui'
import { getProductionBomFn } from '~/functions/inventory/stock-read.fn'
import {
  postProductionFn,
  previewProductionFn,
  saveProductionDraftFn,
} from '~/functions/inventory/stock-write.fn'
import { useDirtyTracker } from '~/hooks/use-dirty-tracker'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useLang } from '~/hooks/use-lang'
import { formatMoney, formatQtyText, toMoney } from '~/lib/kernel'
import { productionBomsQueryOptions } from '~/queries/stock.queries'
import {
  addIngredientLines,
  applyBom,
  clearBom,
  emptyProductionForm,
  formatVariance,
  PRODUCTION_MAX_LINES,
  removeLine,
  scaledStdQty,
  setLineQty,
  setOutputQty,
  setOutputSku,
  toProductionDraftInput,
  varianceText,
  type ProductionFormState,
} from './production-form-state'
import { StockDocFooter } from './StockDocFooter'
import type { ProductionPostResultView, StockFormCallbacks } from './stock-doc-types'
import {
  formatSkuLabel,
  unwrapAction,
  useFormIssues,
  useOutletOptions,
  useStockErrorToast,
  useStockInvalidate,
  type FormIssue,
} from './stock-shared'
import { StockSkuPicker } from './StockSkuPicker'

export interface ProductionFormProps extends StockFormCallbacks {
  initial: ProductionFormState | null
  draftDocNo?: string | null
  canViewCost: boolean
}

type IssueField = 'outlet' | 'outputSku' | 'outputQty' | 'lines' | 'lineQty'

export function ProductionForm({
  initial,
  draftDocNo = null,
  canViewCost,
  onSaved,
  onPosted,
  onClose,
  onCanceled,
}: ProductionFormProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()

  const [state, setState] = useState<ProductionFormState>(() => initial ?? emptyProductionForm())
  const [docNo, setDocNo] = useState<string | null>(draftDocNo)
  const [pickerFor, setPickerFor] = useState<'output' | 'items' | null>(null)
  const [previewResult, setPreviewResult] = useState<ProductionPostResultView | null>(null)
  const { dirty, markSaved, touchProps } = useDirtyTracker(state)
  const bomsQuery = useQuery(productionBomsQueryOptions(slug))

  const takenSkuIds = useMemo(() => {
    const s = new Set(state.lines.map((l) => l.skuId))
    if (state.outputSkuId) s.add(state.outputSkuId)
    return s
  }, [state.lines, state.outputSkuId])

  const firstBadLine = state.lines.find((l) => l.skuId !== '' && !isPositiveQty(l.qty))
  const issues: FormIssue<IssueField>[] = []
  if (!state.outletId) issues.push({ field: 'outlet', focusId: 'prod-outlet' })
  if (!state.outputSkuId) issues.push({ field: 'outputSku', focusId: 'prod-output-pick' })
  if (!isPositiveQty(state.outputQty)) issues.push({ field: 'outputQty', focusId: 'prod-output-qty' })
  if (state.lines.filter((l) => l.skuId !== '').length === 0) {
    issues.push({ field: 'lines', focusId: 'prod-add' })
  }
  if (firstBadLine) issues.push({ field: 'lineQty', focusId: `prod-qty-${firstBadLine.key}` })
  const form = useFormIssues(issues)

  const saveMut = useMutation({
    mutationFn: async () =>
      unwrapAction(await saveProductionDraftFn({ data: toProductionDraftInput(state) })),
    onSuccess: async (saved) => {
      setState((cur) => ({ ...cur, id: saved.id }))
      setDocNo(saved.docNo)
      markSaved()
      toast.show({ tone: 'success', message: t('admin.stock.production.draftSaved', { docNo: saved.docNo }) })
      await invalidate()
      onSaved(saved)
    },
    onError: showStockError,
  })

  const preparePostMut = useMutation({
    mutationFn: async () => {
      const saved = unwrapAction(await saveProductionDraftFn({ data: toProductionDraftInput(state) }))
      setState((cur) => ({ ...cur, id: saved.id }))
      setDocNo(saved.docNo)
      markSaved()
      const preview = unwrapAction(await previewProductionFn({ data: { id: saved.id } }))
      return preview
    },
    onSuccess: (preview) => setPreviewResult(preview),
    onError: showStockError,
  })

  const postMut = useMutation({
    mutationFn: async (id: string) => unwrapAction(await postProductionFn({ data: { id } })),
    onSuccess: async (posted) => {
      setPreviewResult(null)
      toast.show({ tone: 'success', message: t('admin.stock.production.posted', { docNo: posted.docNo }) })
      await invalidate()
      onPosted({ id: posted.id, docNo: posted.docNo })
    },
    onError: (err) => {
      setPreviewResult(null)
      showStockError(err)
    },
  })

  async function handleSelectBom(bomId: string) {
    if (!bomId) {
      setState((cur) => clearBom(cur))
      return
    }
    try {
      const bom = await getProductionBomFn({ data: { id: bomId } })
      setState((cur) => applyBom(cur, bom))
    } catch (err) {
      showStockError(err)
    }
  }

  const dash = t('common.dash')
  const yieldDiff = varianceText(state.stdYieldQty, state.outputQty)

  return (
    <div className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4" {...touchProps}>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Field
          label={t('admin.stock.colOutlet')}
          htmlFor="prod-outlet"
          error={form.has('outlet') ? t('validation.selectRequired', { field: t('admin.stock.colOutlet') }) : undefined}
        >
          <Select
            id="prod-outlet"
            size="md"
            invalid={form.has('outlet')}
            disabled={state.id !== null}
            options={[
              { value: '', label: t('admin.stock.chooseOutlet') },
              ...outlets
                .filter((o) => o.isActive !== false || o.id === state.outletId)
                .map((o) => ({
                  value: o.id,
                  label: outletOptionLabel(t, o.name || o.code, o.isActive),
                })),
            ]}
            value={state.outletId}
            onValueChange={(v) => setState((cur) => ({ ...cur, outletId: v }))}
          />
        </Field>
        <Field label={t('admin.stock.production.bomLabel')} htmlFor="prod-bom">
          <Select
            id="prod-bom"
            size="md"
            options={[
              { value: '', label: t('admin.stock.production.bomNone') },
              ...(bomsQuery.data ?? []).map((b) => ({
                value: b.id,
                label: `${b.outputName} (${b.outputSkuCode})`,
              })),
            ]}
            value={state.bomId ?? ''}
            onValueChange={(v) => void handleSelectBom(v)}
          />
        </Field>
      </div>

      <Field
        label={t('admin.stock.production.outputLabel')}
        htmlFor="prod-output-pick"
        error={form.has('outputSku') ? t('admin.stock.production.outputPick') : undefined}
      >
        <div className="flex flex-wrap items-center gap-2">
          {state.outputSkuId ? (
            <span className="text-body text-ink">
              {formatSkuLabel({ skuCode: state.outputSkuCode, productName: state.outputName })}
            </span>
          ) : null}
          {!state.bomId ? (
            <Button
              id="prod-output-pick"
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setPickerFor('output')}
            >
              {state.outputSkuId
                ? t('admin.stock.production.outputChange')
                : t('admin.stock.production.outputPick')}
            </Button>
          ) : null}
        </div>
      </Field>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Field
            label={t('admin.stock.production.outputQtyLabel')}
            htmlFor="prod-output-qty"
            error={form.has('outputQty') ? t('admin.stock.err.qtyPositive') : undefined}
          >
            <div className="flex items-center gap-2">
              <QtyInput
                id="prod-output-qty"
                value={state.outputQty}
                invalid={form.has('outputQty')}
                onChange={(next) => setState((cur) => setOutputQty(cur, next))}
              />
              {state.outputUomCode ? (
                <span className="text-body-sm text-ink-soft">{state.outputUomCode}</span>
              ) : null}
            </div>
          </Field>
          {state.stdYieldQty ? (
            <p className="text-caption text-ink-soft">
              {`${t('admin.stock.production.stdYieldLabel')}: ${formatQtyText(state.stdYieldQty, locale)} ${state.outputUomCode}`}
              {yieldDiff !== null ? ` · ${t('admin.stock.production.yieldVariance', { diff: formatVariance(yieldDiff, locale) })}` : ''}
            </p>
          ) : null}
        </div>
        <Field label={t('admin.stock.gr.note')} htmlFor="prod-note">
          <Input
            id="prod-note"
            value={state.note}
            maxLength={500}
            onChange={(e) => setState((cur) => ({ ...cur, note: e.target.value }))}
          />
        </Field>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-label font-semibold text-ink">{t('admin.stock.bom.ingredientsTitle')}</h2>
          <Button
            id="prod-add"
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setPickerFor('items')}
          >
            <Plus className="size-4" aria-hidden="true" />
            {t('admin.stock.production.addIngredients')}
          </Button>
        </div>
        {form.has('lines') ? <FieldError>{t('admin.stock.err.docNeedsLine')}</FieldError> : null}
        {state.lines.length > 0 ? (
          <div className="overflow-x-auto rounded-control border border-line">
            <table className="w-full text-left text-body-sm">
              <thead className="border-b border-line bg-surface-sunken text-caption text-ink-soft">
                <tr>
                  <th className="p-2">{t('admin.stock.production.colIngredient')}</th>
                  <th className="p-2">{t('admin.stock.production.colQty')}</th>
                  <th className="p-2 text-right">{t('admin.stock.production.colStd')}</th>
                  <th className="p-2 text-right">{t('admin.stock.production.colVariance')}</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {state.lines.map((line) => {
                  const std = scaledStdQty(line.bomQty, state.stdYieldQty, state.outputQty)
                  const diff = varianceText(std, line.qty)
                  const badQty = form.has('lineQty') && !isPositiveQty(line.qty)
                  return (
                    <tr key={line.key} className="border-b border-line last:border-b-0">
                      <td className="p-2">{formatSkuLabel(line)}</td>
                      <td className="p-2">
                        <div className="flex items-center gap-2">
                          <QtyInput
                            id={`prod-qty-${line.key}`}
                            ariaLabel={t('admin.stock.production.colQty')}
                            value={line.qty}
                            invalid={badQty}
                            onChange={(next) => setState((cur) => setLineQty(cur, line.key, next))}
                          />
                          <span className="text-ink-soft">{line.baseUomCode}</span>
                        </div>
                        {badQty ? <FieldError>{t('admin.stock.err.qtyPositive')}</FieldError> : null}
                      </td>
                      <td className="p-2 text-right font-mono tabular-nums text-ink-soft">
                        {std === null ? dash : formatQtyText(std, locale)}
                      </td>
                      <td className="p-2 text-right font-mono tabular-nums text-ink-soft">
                        {diff === null ? dash : formatVariance(diff, locale)}
                      </td>
                      <td className="p-2 text-right">
                        <IconButton
                          label={t('admin.stock.production.removeLine')}
                          icon={<Trash2 className="size-4" aria-hidden="true" />}
                          size="md"
                          variant="ghost"
                          onClick={() => setState((cur) => removeLine(cur, line.key))}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      <StockDocFooter
        kind="PRODUCTION"
        draftId={state.id}
        docNo={docNo}
        postLabel={t('admin.stock.production.postAction')}
        saving={saveMut.isPending}
        posting={preparePostMut.isPending || postMut.isPending}
        onSaveDraft={() => {
          if (!form.guard()) return
          saveMut.mutate()
        }}
        onPost={() => {
          if (!form.guard()) return
          preparePostMut.mutate()
        }}
        onDone={onClose}
        onCanceled={onCanceled}
      />

      <DirtyBlocker dirty={dirty} />

      <StockSkuPicker
        open={pickerFor !== null}
        onOpenChange={(next) => {
          if (!next) setPickerFor(null)
        }}
        adding={pickerFor === 'items'}
        replacingFilled={pickerFor === 'output' && state.outputSkuId !== ''}
        takenSkuIds={takenSkuIds}
        remainingLines={PRODUCTION_MAX_LINES - state.lines.length}
        onConfirm={(picked) => {
          if (pickerFor === 'output') {
            const p = picked[0]
            if (p) setState((cur) => setOutputSku(cur, p))
            return
          }
          setState((cur) => addIngredientLines(cur, picked))
        }}
      />

      <Dialog
        open={previewResult !== null}
        onOpenChange={(next) => {
          if (!next && !postMut.isPending) setPreviewResult(null)
        }}
        title={t('admin.stock.production.previewTitle')}
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={postMut.isPending}
              onClick={() => setPreviewResult(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              loading={postMut.isPending}
              onClick={() => previewResult && postMut.mutate(previewResult.id)}
            >
              {t('admin.stock.production.confirmPost')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-body-sm">
          <p className="text-ink-soft">{t('admin.stock.production.previewIntro')}</p>
          {canViewCost && previewResult && previewResult.totalInputValue !== null ? (
            <dl className="grid grid-cols-2 gap-2 rounded-control border border-line bg-surface-sunken p-3">
              <div>
                <dt className="text-caption text-ink-soft">{t('admin.stock.production.previewTotal')}</dt>
                <dd className="font-mono font-semibold tabular-nums text-ink">
                  {formatMoney(toMoney(previewResult.totalInputValue), locale)}
                </dd>
              </div>
              {previewResult.unitCost !== null ? (
                <div>
                  <dt className="text-caption text-ink-soft">{t('admin.stock.production.previewUnitCost')}</dt>
                  <dd className="font-mono font-semibold tabular-nums text-ink">
                    {formatMoney(toMoney(previewResult.unitCost), locale)}
                  </dd>
                </div>
              ) : null}
            </dl>
          ) : null}
        </div>
      </Dialog>
    </div>
  )
}
