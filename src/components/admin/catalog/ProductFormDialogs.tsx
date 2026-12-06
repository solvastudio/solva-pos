import { useTranslation } from 'react-i18next'
import { Button, Dialog } from '~/components/ui'
import type { ProductCodeChangePreview, ProductType } from '~/modules/catalog/shared'

export interface DeactivateProductDialogProps {
  open: boolean
  productName: string
  loading: boolean
  onCancel: () => void
  onConfirm: () => void
}

/** Asks for confirmation before a product is deactivated (directly or through the Info form). */
export function DeactivateProductDialog({
  open,
  productName,
  loading,
  onCancel,
  onConfirm,
}: DeactivateProductDialogProps) {
  const { t } = useTranslation()
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel()
      }}
      title={t('admin.catalog.deactivateTitle', { name: productName })}
    >
      <p className="text-body text-ink-soft">{t('admin.catalog.deactivateDesc')}</p>
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button type="button" variant="danger" loading={loading} onClick={onConfirm}>
          {t('admin.catalog.deactivateConfirm')}
        </Button>
      </div>
    </Dialog>
  )
}

export interface SkuPrefixChangeDialogProps {
  /** The dialog is open while a preview exists. */
  preview: ProductCodeChangePreview | null
  fromCode: string
  toCode: string
  saving: boolean
  onCancel: () => void
  onChoose: (renameSkuPrefix: boolean) => void
}

/** Shows which SKU codes follow a product code change and lets the user rename them or keep them. */
export function SkuPrefixChangeDialog({
  preview,
  fromCode,
  toCode,
  saving,
  onCancel,
  onChoose,
}: SkuPrefixChangeDialogProps) {
  const { t } = useTranslation()
  return (
    <Dialog
      open={preview !== null}
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
      title={t('admin.catalog.skuPrefixDialogTitle')}
    >
      {preview ? (
        <div className="flex flex-col gap-4">
          <p className="text-body text-ink">
            {t('admin.catalog.skuPrefixDialogBody', {
              from: fromCode,
              to: toCode,
            })}
          </p>
          {preview.plan.rename.length > 0 ? (
            <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-sm border border-line">
              {preview.plan.rename.map((r) => (
                <li key={r.id} className="px-3 py-2 font-mono text-caption text-ink">
                  {t('admin.catalog.skuPrefixRenameItem', { from: r.from, to: r.to })}
                </li>
              ))}
            </ul>
          ) : null}
          {preview.plan.skipped.length > 0 ? (
            <div className="flex flex-col gap-1">
              <p className="text-caption font-semibold text-ink-soft">
                {t('admin.catalog.skuPrefixSkippedTitle', {
                  count: preview.plan.skipped.length,
                })}
              </p>
              <ul className="flex flex-col gap-1">
                {preview.plan.skipped.map((s) => (
                  <li key={s.id} className="font-mono text-caption text-ink-soft">
                    {t(
                      s.reason === 'TOO_LONG'
                        ? 'admin.catalog.skuPrefixSkippedTooLong'
                        : 'admin.catalog.skuPrefixSkippedManual',
                      { code: s.skuCode },
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="secondary" onClick={onCancel}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              loading={saving}
              onClick={() => onChoose(false)}
            >
              {t('admin.catalog.skuPrefixKeep')}
            </Button>
            <Button
              type="button"
              loading={saving}
              disabled={preview.plan.rename.length === 0}
              onClick={() => onChoose(true)}
            >
              {t('admin.catalog.skuPrefixApply')}
            </Button>
          </div>
        </div>
      ) : null}
    </Dialog>
  )
}

export interface ProductTypeChangeDialogProps {
  open: boolean
  fromType: ProductType | null
  toType: ProductType
  recipeItemCount: number
  modifierGroupLinkCount: number
  saving: boolean
  onCancel: () => void
  onConfirm: () => void
}

/** Confirms a RETAIL <-> MENU_FNB switch and warns about recipes/modifiers that go dormant or return. */
export function ProductTypeChangeDialog({
  open,
  fromType,
  toType,
  recipeItemCount,
  modifierGroupLinkCount,
  saving,
  onCancel,
  onConfirm,
}: ProductTypeChangeDialogProps) {
  const { t } = useTranslation()
  const fromLabel = fromType ? t(`admin.catalog.type${fromType}`) : ''
  const toLabel = t(`admin.catalog.type${toType}`)
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel()
      }}
      title={t('admin.catalog.typeChangeDialog.title', { from: fromLabel, to: toLabel })}
    >
      <div className="flex flex-col gap-3">
        <p className="text-body text-ink-soft">
          {t(
            toType === 'RETAIL'
              ? 'admin.catalog.typeChangeDialog.toRetailStockNote'
              : 'admin.catalog.typeChangeDialog.toMenuFnbNote',
            { from: fromLabel, to: toLabel },
          )}
        </p>
        {recipeItemCount > 0 || modifierGroupLinkCount > 0 ? (
          <p className="text-body font-medium text-warning-ink">
            {t(
              toType === 'RETAIL'
                ? 'admin.catalog.typeChangeDialog.dormantWarning'
                : 'admin.catalog.typeChangeDialog.reactivateNote',
              { recipes: recipeItemCount, modifiers: modifierGroupLinkCount },
            )}
          </p>
        ) : null}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button type="button" loading={saving} onClick={onConfirm}>
          {t('admin.catalog.typeChangeDialog.confirm')}
        </Button>
      </div>
    </Dialog>
  )
}
