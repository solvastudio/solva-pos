import type { Dispatch, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Chip, FieldError, Input, Plus, Switch, Trash2 } from '~/components/ui'
import type { DraftAttribute, VariantProblem } from './use-product-form-fields'

export interface ProductVariantFieldsProps {
  hasVariants: boolean
  setHasVariants: (value: boolean) => void
  draftAttrs: DraftAttribute[]
  setDraftAttrs: Dispatch<SetStateAction<DraftAttribute[]>>
  /** SKU combinations the draft would create. */
  specs: ReadonlyArray<{ skuCode: string; variantLabel: string | null }>
  /** Why the draft cannot be saved; replaces the preview. */
  problem: VariantProblem | null
  /** Prefix of the input ids, `<prefix>-variant-<name|values>-<row>`, used to focus the one at fault. */
  idPrefix: string
  disabled: boolean
}

/** Variant switch and attribute editor, used only when creating a product. */
export function ProductVariantFields({
  hasVariants,
  setHasVariants,
  draftAttrs,
  setDraftAttrs,
  specs,
  problem,
  idPrefix,
  disabled,
}: ProductVariantFieldsProps) {
  const { t } = useTranslation()
  const isAtFault = (input: VariantProblem['input'], row: number) =>
    problem?.input === input && (problem.row === null || problem.row === row)

  return (
    <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
      <Switch
        label={t('admin.catalog.hasVariantsLabel')}
        checked={hasVariants}
        disabled={disabled}
        onCheckedChange={setHasVariants}
      />
      {hasVariants ? (
        <div className="flex flex-col gap-3">
          <p className="text-caption text-ink-soft">{t('admin.catalog.variantModeHint')}</p>
          {draftAttrs.map((attr, idx) => (
            <div key={attr.id} className="grid grid-cols-1 gap-2 sm:grid-cols-5">
              <div className="sm:col-span-2">
                <Input
                  id={`${idPrefix}-variant-name-${idx}`}
                  invalid={isAtFault('name', idx)}
                  value={attr.name}
                  aria-label={t('admin.catalog.attributeNameLabel')}
                  placeholder={t('admin.catalog.attributeNameLabel')}
                  onChange={(e) =>
                    setDraftAttrs((prev) =>
                      prev.map((p, i) => (i === idx ? { ...p, name: e.target.value } : p)),
                    )
                  }
                />
              </div>
              <div className="sm:col-span-2">
                <Input
                  id={`${idPrefix}-variant-values-${idx}`}
                  invalid={isAtFault('values', idx)}
                  value={attr.valuesRaw}
                  aria-label={t('admin.catalog.attributeValuesLabel')}
                  placeholder={t('admin.catalog.attributeValuesLabel')}
                  onChange={(e) =>
                    setDraftAttrs((prev) =>
                      prev.map((p, i) =>
                        i === idx ? { ...p, valuesRaw: e.target.value } : p,
                      ),
                    )
                  }
                />
              </div>
              <div className="flex items-center">
                {draftAttrs.length > 1 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setDraftAttrs((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    <Trash2 className="size-4" />
                  </Button>
                ) : null}
              </div>
            </div>
          ))}
          {draftAttrs.length < 3 ? (
            <div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() =>
                  setDraftAttrs((prev) => [
                    ...prev,
                    { id: `attr-${prev.length + 1}`, name: '', valuesRaw: '' },
                  ])
                }
              >
                <Plus className="size-4" />
                {t('admin.catalog.addAttribute')}
              </Button>
            </div>
          ) : null}

          {problem ? (
            <div role="alert">
              <FieldError>{problem.message}</FieldError>
            </div>
          ) : specs.length > 0 ? (
            <div className="rounded-sm bg-surface-sunken p-3">
              <p className="mb-2 text-caption font-semibold text-ink">
                {t('admin.catalog.previewCombinations', {
                  count: specs.length,
                })}
              </p>
              <div className="flex flex-wrap gap-2">
                {specs.slice(0, 12).map((s) => (
                  <Chip key={s.skuCode} status="tag" label={`${s.skuCode}: ${s.variantLabel}`} />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
