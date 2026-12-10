import type { Dispatch, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Chip, Input, Plus, Switch, Trash2 } from '~/components/ui'
import type { DraftAttribute } from './use-product-form-fields'

export interface ProductVariantFieldsProps {
  hasVariants: boolean
  setHasVariants: (value: boolean) => void
  draftAttrs: DraftAttribute[]
  setDraftAttrs: Dispatch<SetStateAction<DraftAttribute[]>>
  /** SKU combinations the draft would create, or why it cannot create them. */
  variantPreview: {
    specs: ReadonlyArray<{ skuCode: string; variantLabel: string | null }>
    error: string | null
  }
  disabled: boolean
}

/** Variant switch and attribute editor, used only when creating a product. */
export function ProductVariantFields({
  hasVariants,
  setHasVariants,
  draftAttrs,
  setDraftAttrs,
  variantPreview,
  disabled,
}: ProductVariantFieldsProps) {
  const { t } = useTranslation()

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

          {variantPreview.error ? (
            <p role="alert" className="text-body text-danger-ink">
              {variantPreview.error}
            </p>
          ) : variantPreview.specs.length > 0 ? (
            <div className="rounded-sm bg-surface-sunken p-3">
              <p className="mb-2 text-caption font-semibold text-ink">
                {t('admin.catalog.previewCombinations', {
                  count: variantPreview.specs.length,
                })}
              </p>
              <div className="flex flex-wrap gap-2">
                {variantPreview.specs.slice(0, 12).map((s) => (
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
