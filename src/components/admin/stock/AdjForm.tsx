import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DirtyBlocker } from '~/components/admin/DirtyBlocker'
import { Field, Input, QTY_INPUT_INVALID } from '~/components/ui'
import { lookupStockBarcodeFn } from '~/functions/inventory/stock-read.fn'
import { useDirtyTracker } from '~/hooks/use-dirty-tracker'
import type { SkuPickerOption } from '~/modules/catalog/shared'
import { businessTypeAllowsFnb, type BusinessType } from '~/modules/identity/shared'
import { directionForReason } from '~/modules/inventory/shared'
import {
  ADJ_MAX_LINES,
  addMenuLines,
  addPickedLines,
  addScannedLine,
  emptyAdjForm,
  toAdjDraftInput,
  type AdjFormLine,
  type AdjFormState,
} from './adj-form-state'
import { AdjHeaderFields } from './AdjHeaderFields'
import { AdjLineTable } from './AdjLineTable'
import { AdjPostDialog } from './AdjPostDialog'
import { AdjWasteDialog } from './AdjWasteDialog'
import { BarcodeScanInput } from './BarcodeScanInput'
import { StockDocFooter } from './StockDocFooter'
import type { StockFormCallbacks } from './stock-doc-types'
import { StockSkuPicker } from './StockSkuPicker'
import { lineSkuLabel, useFormIssues, useKnownSkus, type FormIssue } from './stock-shared'
import { useAdjMutations } from './use-adj-mutations'

export interface AdjFormProps extends StockFormCallbacks {
  initial: AdjFormState | null
  draftDocNo?: string | null
  canViewCost: boolean
  businessType: BusinessType
}

export function AdjForm({
  initial,
  draftDocNo = null,
  canViewCost,
  businessType,
  onSaved,
  onPosted,
  onClose,
  onCanceled,
}: AdjFormProps) {
  const { t } = useTranslation()

  const [state, setState] = useState<AdjFormState>(() => initial ?? emptyAdjForm())
  const { dirty, markSaved, touchProps } = useDirtyTracker(state)
  const lineSkuIds = useMemo(() => state.lines.flatMap((l) => [l.skuId, l.fromMenuSkuId ?? '']), [state.lines])
  const { skus, remember, ensure } = useKnownSkus(lineSkuIds)
  const skuById = useMemo(() => new Map(skus.map((s) => [s.skuId, s])), [skus])
  const usedSkuIds = useMemo(() => new Set(state.lines.flatMap((l) => (l.skuId ? [l.skuId] : []))), [state.lines])
  const remainingLines = ADJ_MAX_LINES - state.lines.filter((l) => l.skuId !== '').length
  /** `replaceKey` set = change the item of that line; null = add items. */
  const [stockPick, setStockPick] = useState<{ replaceKey: string | null } | null>(null)

  const [wasteOpen, setWasteOpen] = useState(false)

  const updateLine = (key: string, patch: Partial<AdjFormLine>) =>
    setState((cur) => ({
      ...cur,
      lines: cur.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    }))

  const handlePicked = (picked: SkuPickerOption[]) => {
    remember(picked)
    const replaceKey = stockPick?.replaceKey ?? null
    if (replaceKey) {
      const only = picked[0]
      if (only) updateLine(replaceKey, { skuId: only.skuId, uomId: '', uomCode: '' })
      return
    }
    setState((cur) => addPickedLines(cur, picked))
  }

  const handleScan = async (barcode: string): Promise<string | null> => {
    const match = await lookupStockBarcodeFn({
      data: { barcode, ...(state.outletId ? { outletId: state.outletId } : {}) },
    })
    if (!match) return t('admin.stock.scanUnknown')
    const [scanned] = await ensure([match.skuId])
    if (!scanned || scanned.productType === 'MENU_FNB') return t('admin.stock.scanNotInList')
    const next = addScannedLine(state, match)
    if (next === 'QTY_INVALID') return t('admin.stock.scanQtyInvalid')
    setState(next)
    return null
  }

  const draftPayload = useMemo(() => toAdjDraftInput(state, skus), [state, skus])
  const skuLines = state.lines.filter((l) => l.skuId !== '')
  const emptyQtyLine = skuLines.find((l) => l.qty.trim() === '')
  const badQtyLine = state.lines.find((l) => l.qty === QTY_INPUT_INVALID)
  const fixedDir = directionForReason(state.reason)
  const needsDirection =
    fixedDir === null && skuLines.some((l) => l.direction === null && l.fromMenuSkuId === null)
  const issues: FormIssue<'outlet' | 'productionOrder' | 'lines' | 'qtyEmpty' | 'qty' | 'direction'>[] = []
  if (state.outletId === '') issues.push({ field: 'outlet', focusId: 'adj-outlet' })
  if (state.reason === 'KOREKSI_PRODUKSI' && !state.productionOrderId) {
    issues.push({ field: 'productionOrder', focusId: 'adj-production' })
  }
  if (draftPayload.lines.length === 0) issues.push({ field: 'lines', focusId: `adj-sku-${state.lines[0]?.key ?? ''}` })
  if (emptyQtyLine) issues.push({ field: 'qtyEmpty', focusId: `adj-qty-${emptyQtyLine.key}` })
  if (badQtyLine) issues.push({ field: 'qty', focusId: `adj-qty-${badQtyLine.key}` })
  if (needsDirection) issues.push({ field: 'direction', focusId: '' })
  const form = useFormIssues(issues)

  const { saveMut, preparePostMut, postMut, docNo, previewResult, setPreviewResult } = useAdjMutations({
    state,
    skus,
    setState,
    markSaved,
    draftDocNo,
    onSaved,
    onPosted,
  })

  const allowWaste = businessTypeAllowsFnb(businessType) && fixedDir !== 'IN' && state.reason !== 'KOREKSI_PRODUKSI'

  return (
    <section
      aria-label={t('admin.stock.adj.formTitle')}
      className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5"
      {...touchProps}
    >
      <DirtyBlocker dirty={dirty} />

      <AdjHeaderFields
        state={state}
        onChange={setState}
        errors={{ outlet: form.has('outlet'), productionOrder: form.has('productionOrder') }}
      />

      <BarcodeScanInput id="adj-scan" onScan={handleScan} />

      <AdjLineTable
        state={state}
        onChange={setState}
        onUpdateLine={updateLine}
        onPickItem={(replaceKey) => setStockPick({ replaceKey })}
        onAddWaste={allowWaste ? () => setWasteOpen(true) : undefined}
        skuById={skuById}
        remainingLines={remainingLines}
        errors={{ lines: form.has('lines'), qtyEmpty: form.has('qtyEmpty'), direction: form.has('direction') }}
      />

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

      <StockDocFooter
        kind="ADJ"
        draftId={state.id}
        docNo={docNo}
        postLabel={t('admin.stock.adj.postAction')}
        saving={saveMut.isPending}
        posting={preparePostMut.isPending || postMut.isPending}
        onSaveDraft={() => form.guard() && saveMut.mutate()}
        onPost={() => form.guard() && preparePostMut.mutate()}
        onDone={onClose}
        onCanceled={onCanceled}
      />

      {wasteOpen ? (
        <AdjWasteDialog
          onClose={() => setWasteOpen(false)}
          labelOf={(skuId) => lineSkuLabel(skuById, { skuId })}
          onMenuPicked={remember}
          onAdd={(menuSkuId, portions, lines) => setState((cur) => addMenuLines(cur, menuSkuId, portions, lines))}
        />
      ) : null}

      <AdjPostDialog
        preview={previewResult}
        canViewCost={canViewCost}
        posting={postMut.isPending}
        onClose={() => setPreviewResult(null)}
        onConfirm={(id) => postMut.mutate(id)}
      />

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
