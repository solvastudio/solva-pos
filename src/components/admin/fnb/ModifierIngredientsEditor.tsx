import { useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { SkuPickerDialog } from '~/components/admin/SkuPickerDialog'
import { Button, FieldError, Plus, QtyInput, Select, Trash2 } from '~/components/ui'
import { searchIngredientOptionsFn } from '~/functions/catalog/recipe.fn'
import type { ModifierAdjustType } from '~/lib/contracts'
import type { ModifierIngredientView, SkuPickerOption } from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'
import type { IngredientDraft, IngredientIssueField } from './modifier-ingredient-draft'

/** Which picker is open: adding rows, changing the source ingredient, or picking a REPLACE replacement. */
type PickerTarget =
  | { kind: 'add' }
  | { kind: 'replace'; index: number }
  | { kind: 'replacement'; index: number }

function labelOf(name: string, variant: string | null, code: string, uom: string): string {
  return `${variant ? `${name} — ${variant}` : name} (${code}) — ${uom}`
}

export interface ModifierIngredientsEditorProps {
  tenantSlug: string
  /** Menu SKU that must not be offered as its own ingredient. */
  excludeMenuSkuId?: string
  /** Prefix of the input ids, matching `ingredientIssues`. */
  idPrefix: string
  rows: IngredientDraft[]
  onRowsChange: Dispatch<SetStateAction<IngredientDraft[]>>
  /** Stored ingredients, for the labels of rows that were not picked in this session. */
  saved: readonly ModifierIngredientView[]
  hasIssue: (field: IngredientIssueField) => boolean
  note?: ReactNode
  emptyText?: string
}

/** Ingredient rows of a modifier option or of its per-SKU override, with the SKU picker. */
export function ModifierIngredientsEditor({
  tenantSlug,
  excludeMenuSkuId,
  idPrefix,
  rows,
  onRowsChange,
  saved,
  hasIssue,
  note,
  emptyText,
}: ModifierIngredientsEditorProps) {
  const { t } = useTranslation()
  const [picker, setPicker] = useState<PickerTarget | null>(null)
  // Display data of ingredients picked in this session.
  const [pickedMeta, setPickedMeta] = useState<ReadonlyMap<string, SkuPickerOption>>(() => new Map())

  const labels = new Map<string, string>()
  for (const i of saved) {
    labels.set(
      i.ingredientSkuId,
      labelOf(i.ingredientProductName, i.ingredientVariantLabel, i.ingredientSkuCode, i.uomCode),
    )
    if (i.replacementSkuId && i.replacementProductName) {
      labels.set(
        i.replacementSkuId,
        labelOf(
          i.replacementProductName,
          i.replacementVariantLabel,
          i.replacementSkuCode ?? '',
          i.replacementUomCode ?? '',
        ),
      )
    }
  }
  for (const p of pickedMeta.values()) {
    labels.set(p.skuId, labelOf(p.productName, p.variantLabel, p.skuCode, p.baseUomCode))
  }

  const patchRow = (index: number, patch: Partial<IngredientDraft>) =>
    onRowsChange((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)))

  function applyPicked(picked: SkuPickerOption[]) {
    if (!picker || picked.length === 0) return
    setPickedMeta((prev) => {
      const next = new Map(prev)
      for (const p of picked) next.set(p.skuId, p)
      return next
    })
    if (picker.kind === 'replacement') {
      patchRow(picker.index, { replacementSkuId: picked[0]!.skuId })
      return
    }
    if (picker.kind === 'replace') {
      patchRow(picker.index, { ingredientSkuId: picked[0]!.skuId })
      return
    }
    onRowsChange((prev) => {
      const used = new Set(prev.map((r) => r.ingredientSkuId))
      return [
        ...prev,
        ...picked
          .filter((p) => !used.has(p.skuId))
          .map((p) => ({
            ingredientSkuId: p.skuId,
            adjustType: 'ADD' as const,
            qty: '1',
            replacementSkuId: '',
          })),
      ]
    })
  }

  return (
    <div className="flex flex-col gap-3 rounded-sm border border-line bg-surface-sunken p-3">
      <div className="flex items-center justify-between">
        <span className="text-body font-medium text-ink">{t('admin.modifier.ingredientsTitle')}</span>
        <Button type="button" variant="secondary" size="sm" onClick={() => setPicker({ kind: 'add' })}>
          <Plus className="size-4" aria-hidden="true" />
          <span>{t('admin.modifier.addIngredientButton')}</span>
        </Button>
      </div>
      {note}

      {rows.length === 0 && emptyText ? <p className="text-body-sm text-ink-soft">{emptyText}</p> : null}

      {rows.map((row, idx) => (
        <div key={idx} className="flex flex-col gap-1">
          <div className="grid grid-cols-1 gap-2 md:grid-cols-12 md:items-center">
            <div className="flex flex-wrap items-center gap-2 md:col-span-5">
              <span className="min-w-0 break-words text-body text-ink">
                {labels.get(row.ingredientSkuId) ?? row.ingredientSkuId}
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={() => setPicker({ kind: 'replace', index: idx })}>
                {t('admin.skuPicker.changeItem')}
              </Button>
            </div>
            <div className="md:col-span-4">
              <Select
                size="md"
                ariaLabel={t('admin.modifier.adjustTypeLabel')}
                value={row.adjustType}
                onValueChange={(val) =>
                  patchRow(idx, {
                    adjustType: val as ModifierAdjustType,
                    qty: val === 'REMOVE' ? '' : row.qty || '1',
                    replacementSkuId: val === 'REPLACE' ? row.replacementSkuId : '',
                  })
                }
                options={[
                  { value: 'ADD', label: t('admin.modifier.adjustADD') },
                  { value: 'REDUCE', label: t('admin.modifier.adjustREDUCE') },
                  { value: 'REMOVE', label: t('admin.modifier.adjustREMOVE') },
                  { value: 'REPLACE', label: t('admin.modifier.adjustREPLACE') },
                ]}
              />
            </div>
            <div className="md:col-span-2">
              <QtyInput
                id={`${idPrefix}-qty-${idx}`}
                ariaLabel={
                  row.adjustType === 'REPLACE' ? t('admin.modifier.replacementLabel') : t('admin.modifier.qtyLabel')
                }
                disabled={row.adjustType === 'REMOVE'}
                invalid={hasIssue(`qty-${idx}`)}
                value={row.adjustType === 'REMOVE' ? '' : row.qty}
                onChange={(next) => patchRow(idx, { qty: next })}
              />
            </div>
            <div className="flex justify-end md:col-span-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t('admin.recipe.removeRow')}
                onClick={() => onRowsChange((prev) => prev.filter((_, i) => i !== idx))}
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            </div>
          </div>
          {row.adjustType === 'REPLACE' ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-body-sm text-ink-soft">{t('admin.modifier.replacementLabel')}</span>
              {row.replacementSkuId ? (
                <span className="min-w-0 break-words text-body text-ink">
                  {labels.get(row.replacementSkuId) ?? row.replacementSkuId}
                </span>
              ) : null}
              <Button
                id={`${idPrefix}-repl-${idx}`}
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setPicker({ kind: 'replacement', index: idx })}
              >
                {row.replacementSkuId
                  ? t('admin.modifier.changeReplacementButton')
                  : t('admin.modifier.pickReplacementButton')}
              </Button>
            </div>
          ) : null}
          {hasIssue(`qty-${idx}`) ? <FieldError>{t('admin.modifier.ingredientQtyInvalid')}</FieldError> : null}
          {hasIssue(`replacement-${idx}`) ? (
            <FieldError>
              {row.replacementSkuId
                ? t('admin.modifier.replacementSame')
                : t('admin.modifier.replacementRequired')}
            </FieldError>
          ) : null}
        </div>
      ))}

      <SkuPickerDialog
        open={picker !== null}
        onOpenChange={(next) => {
          if (!next) setPicker(null)
        }}
        title={
          picker?.kind === 'replacement'
            ? t('admin.modifier.titlePickReplacement')
            : picker?.kind === 'replace'
              ? t('admin.skuPicker.titleReplace')
              : t('admin.skuPicker.titleIngredient')
        }
        mode={picker?.kind === 'add' ? 'multi' : 'single'}
        queryKey={qk.ingredientSearch(tenantSlug, excludeMenuSkuId)}
        fetchPage={({ search, offset }) =>
          searchIngredientOptionsFn({ data: { search, offset, excludeMenuSkuId } })
        }
        takenSkuIds={
          picker?.kind === 'replacement'
            ? new Set([rows[picker.index]?.ingredientSkuId ?? ''])
            : new Set(rows.map((r) => r.ingredientSkuId))
        }
        lockTaken
        onConfirm={applyPicked}
      />
    </div>
  )
}
