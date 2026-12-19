import { useMutation } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DirtyBlocker } from '~/components/admin/DirtyBlocker'
import {
  Button,
  Field,
  FieldError,
  IconButton,
  Input,
  Plus,
  isPositiveQty,
  QtyInput,
  Trash2,
  useToast,
} from '~/components/ui'
import { saveProductionBomFn } from '~/functions/inventory/stock-write.fn'
import { useDirtyTracker } from '~/hooks/use-dirty-tracker'
import { stockDocListPath } from '~/lib/admin-nav/stock-docs'
import { StockDocPageHeader } from './StockDocPageHeader'
import type { ProductionBomDetailView } from './stock-doc-types'
import { useStockBackTarget } from './stock-doc-route'
import {
  formatSkuLabel,
  unwrapAction,
  useFormIssues,
  useStockErrorToast,
  useStockInvalidate,
  type FormIssue,
} from './stock-shared'
import { StockSkuPicker } from './StockSkuPicker'
import { useStockDocNavigate } from './use-stock-doc-navigate'

export interface ProductionBomFormPageProps {
  bom?: ProductionBomDetailView
  back: string | undefined
}

interface DraftItem {
  skuId: string
  label: string
  unit: string
  qty: string
}

type IssueField = 'output' | 'yield' | 'items' | `qty-${number}` | 'self'

const LIST = stockDocListPath('production-boms')

export function ProductionBomFormPage({ bom, back }: ProductionBomFormPageProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const goTo = useStockDocNavigate()
  const backTarget = useStockBackTarget(back, LIST)

  const [output, setOutput] = useState<{ skuId: string; label: string; unit: string } | null>(
    bom
      ? {
          skuId: bom.outputSkuId,
          label: formatSkuLabel({ skuCode: bom.outputSkuCode, productName: bom.outputName }),
          unit: bom.baseUomCode,
        }
      : null,
  )
  const [yieldQty, setYieldQty] = useState(bom?.stdYieldQty ?? '')
  const [note, setNote] = useState(bom?.note ?? '')
  const [items, setItems] = useState<DraftItem[]>(
    bom
      ? bom.items.map((i) => ({
          skuId: i.ingredientSkuId,
          label: formatSkuLabel({ skuCode: i.skuCode, productName: i.productName }),
          unit: i.baseUomCode,
          qty: i.qty,
        }))
      : [],
  )
  const [pickerFor, setPickerFor] = useState<'output' | 'items' | null>(null)
  const { dirty, markSaved, touchProps } = useDirtyTracker({ output, yieldQty, note, items })

  const takenSkuIds = useMemo(() => {
    const s = new Set(items.map((i) => i.skuId))
    if (output) s.add(output.skuId)
    return s
  }, [items, output])

  const issues: FormIssue<IssueField>[] = []
  if (output === null) issues.push({ field: 'output', focusId: 'bom-output-btn' })
  if (!isPositiveQty(yieldQty)) issues.push({ field: 'yield', focusId: 'bom-yield' })
  if (items.length === 0) issues.push({ field: 'items', focusId: 'bom-add-items' })
  items.forEach((item, idx) => {
    if (!isPositiveQty(item.qty)) issues.push({ field: `qty-${idx}`, focusId: `bom-qty-${idx}` })
  })
  if (output && items.some((i) => i.skuId === output.skuId)) {
    issues.push({ field: 'self', focusId: 'bom-add-items' })
  }
  const form = useFormIssues(issues)

  const saveMut = useMutation({
    mutationFn: async () =>
      unwrapAction(
        await saveProductionBomFn({
          data: {
            ...(bom ? { id: bom.id } : {}),
            outputSkuId: output!.skuId,
            stdYieldQty: yieldQty,
            note: note.trim() || null,
            items: items.map((i) => ({ ingredientSkuId: i.skuId, qty: i.qty })),
          },
        }),
      ),
    onSuccess: async () => {
      markSaved()
      toast.show({ tone: 'success', message: t('admin.stock.bom.saved') })
      await invalidate()
      void goTo(backTarget.path, { replace: true, ignoreBlocker: true, search: backTarget.search })
    },
    onError: showStockError,
  })

  const title = bom ? t('admin.stock.bom.formTitleEdit') : t('admin.stock.bom.formTitleNew')

  return (
    <div className="flex flex-col gap-4">
      <StockDocPageHeader title={title} back={back} fallback={LIST} />
      <section
        aria-label={title}
        className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4"
        {...touchProps}
      >
        <div className="flex flex-col gap-1">
          <Field
            label={t('admin.stock.bom.outputLabel')}
            htmlFor="bom-output-btn"
            error={form.has('output') ? t('admin.stock.bom.errOutputRequired') : undefined}
          >
            <div className="flex flex-wrap items-center gap-2">
              {output ? <span className="text-body text-ink">{output.label}</span> : null}
              <Button
                id="bom-output-btn"
                type="button"
                variant="secondary"
                size="sm"
                disabled={Boolean(bom)}
                onClick={() => setPickerFor('output')}
              >
                {output ? t('admin.stock.bom.outputChange') : t('admin.stock.bom.outputPick')}
              </Button>
            </div>
          </Field>
          {bom ? <p className="text-caption text-ink-soft">{t('admin.stock.bom.outputLockedHint')}</p> : null}
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field
            label={t('admin.stock.bom.yieldLabel')}
            htmlFor="bom-yield"
            error={form.has('yield') ? t('admin.stock.bom.errYieldPositive') : undefined}
          >
            <div className="flex items-center gap-2">
              <QtyInput
                id="bom-yield"
                value={yieldQty}
                invalid={form.has('yield')}
                onChange={setYieldQty}
              />
              {output?.unit ? <span className="text-body-sm text-ink-soft">{output.unit}</span> : null}
            </div>
          </Field>
          <Field label={t('admin.stock.bom.noteLabel')} htmlFor="bom-note">
            <Input
              id="bom-note"
              value={note}
              maxLength={200}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-label font-semibold text-ink">{t('admin.stock.bom.ingredientsTitle')}</h2>
            <Button
              id="bom-add-items"
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setPickerFor('items')}
            >
              <Plus className="size-4" aria-hidden="true" />
              {t('admin.stock.bom.addIngredients')}
            </Button>
          </div>
          {form.has('items') ? <FieldError>{t('admin.stock.bom.errItemsRequired')}</FieldError> : null}
          {form.has('self') ? <FieldError>{t('admin.stock.bom.errIngredientIsOutput')}</FieldError> : null}
          {items.length === 0 ? (
            <p className="text-body-sm text-ink-soft">{t('admin.stock.bom.emptyIngredients')}</p>
          ) : (
            <div className="overflow-x-auto rounded-control border border-line">
              <table className="w-full text-left text-body-sm">
                <thead className="border-b border-line bg-surface-sunken text-caption text-ink-soft">
                  <tr>
                    <th className="p-2">{t('admin.stock.bom.colIngredient')}</th>
                    <th className="p-2">{t('admin.stock.bom.colQty')}</th>
                    <th className="p-2">{t('admin.stock.bom.colUnit')}</th>
                    <th className="p-2" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, idx) => (
                    <tr key={item.skuId} className="border-b border-line last:border-b-0">
                      <td className="p-2">{item.label}</td>
                      <td className="p-2">
                        <QtyInput
                          id={`bom-qty-${idx}`}
                          ariaLabel={t('admin.stock.bom.colQty')}
                          value={item.qty}
                          invalid={form.has(`qty-${idx}`)}
                          onChange={(next) =>
                            setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, qty: next } : it)))
                          }
                        />
                        {form.has(`qty-${idx}`) ? (
                          <FieldError>{t('admin.stock.bom.errQtyPositive')}</FieldError>
                        ) : null}
                      </td>
                      <td className="p-2 text-ink-soft">{item.unit}</td>
                      <td className="p-2 text-right">
                        <IconButton
                          label={t('admin.stock.bom.removeIngredient')}
                          icon={<Trash2 className="size-4" aria-hidden="true" />}
                          size="md"
                          variant="ghost"
                          onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <Button
            type="button"
            variant="secondary"
            onClick={() => void goTo(backTarget.path, { search: backTarget.search })}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            loading={saveMut.isPending}
            onClick={() => {
              if (!form.guard()) return
              saveMut.mutate()
            }}
          >
            {t('common.save')}
          </Button>
        </div>
      </section>

      <DirtyBlocker dirty={dirty} />

      <StockSkuPicker
        open={pickerFor !== null}
        onOpenChange={(next) => {
          if (!next) setPickerFor(null)
        }}
        adding={pickerFor === 'items'}
        replacingFilled={pickerFor === 'output' && output !== null}
        takenSkuIds={takenSkuIds}
        remainingLines={100 - items.length}
        onConfirm={(picked) => {
          if (pickerFor === 'output') {
            const p = picked[0]
            if (p) setOutput({ skuId: p.skuId, label: formatSkuLabel(p), unit: p.baseUomCode })
            return
          }
          setItems((prev) => {
            const have = new Set(prev.map((i) => i.skuId))
            return [
              ...prev,
              ...picked
                .filter((p) => !have.has(p.skuId))
                .map((p) => ({ skuId: p.skuId, label: formatSkuLabel(p), unit: p.baseUomCode, qty: '' })),
            ]
          })
        }}
      />
    </div>
  )
}
