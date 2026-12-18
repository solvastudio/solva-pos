import { useTranslation } from 'react-i18next'
import { Button, Card, Chip, PencilLine, Plus, Trash2, TriangleAlert, Unlink } from '~/components/ui'
import { formatMoney, formatQtyText, toMoney, type LocaleId } from '~/lib/kernel'
import type { ModifierView, ProductModifierGroupView } from '~/modules/catalog/shared'

export interface ModifierGroupCardProps {
  group: ProductModifierGroupView
  mode: 'edit' | 'readOnly' | 'dormant'
  /** The user may add, edit and delete groups and options (edit mode only). */
  canEdit: boolean
  /** The user may only unlink the group (dormant mode). */
  canUnlinkOnly: boolean
  locale: LocaleId
  onAddOption: () => void
  onEditGroup: () => void
  onUnlink: () => void
  onDeleteGroup: () => void
  onEditOption: (mod: ModifierView) => void
  onDeleteOption: (modifierId: string) => void
}

/** One modifier group linked to the product: its rule, actions and options. */
export function ModifierGroupCard({
  group,
  mode,
  canEdit: effectiveCanEdit,
  canUnlinkOnly,
  locale,
  onAddOption,
  onEditGroup,
  onUnlink,
  onDeleteGroup,
  onEditOption,
  onDeleteOption,
}: ModifierGroupCardProps) {
  const { t } = useTranslation()
  const translate = t as (k: string, p?: Record<string, string | number>) => string
  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className={
            mode === 'dormant'
              ? 'flex flex-wrap items-center gap-2 opacity-60'
              : 'flex flex-wrap items-center gap-2'
          }
        >
          <h3 className="text-h3 font-semibold text-ink">{group.name}</h3>
          <Chip
            status={group.isActive ? 'active' : 'inactive'}
            label={
              group.isActive
                ? t('admin.tables.statusActive')
                : t('admin.tables.statusInactive')
            }
          />
          <span className="text-caption text-ink-soft">
            {t('admin.modifier.ruleSummary', {
              type: translate(`admin.modifier.selection${group.selectionType}`),
              min: group.minSelect,
              max: group.maxSelect === null ? '∞' : group.maxSelect,
            })}
          </span>
        </div>

        {effectiveCanEdit || canUnlinkOnly ? (
          <div className="flex flex-wrap items-center gap-1">
            {effectiveCanEdit ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onAddOption}
                >
                  <Plus className="size-4" aria-hidden="true" />
                  <span>{t('admin.modifier.addOptionButton')}</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onEditGroup}
                >
                  <PencilLine className="size-4" aria-hidden="true" />
                  <span>{t('admin.modifier.editGroupButton')}</span>
                </Button>
              </>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onUnlink}
            >
              <Unlink className="size-4" aria-hidden="true" />
              <span>{t('admin.modifier.unlinkButton')}</span>
            </Button>
            {effectiveCanEdit ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`${t('admin.modifier.deleteGroupButton')} ${group.name}`}
                onClick={onDeleteGroup}
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className={mode === 'dormant' ? 'flex flex-col gap-3 opacity-60' : 'flex flex-col gap-3'}>
        {group.negativeDeltaWarning ? (
          <div
            role="status"
            className="flex items-center gap-2 rounded-sm border border-warning-line bg-warning-soft p-3 text-body-sm text-warning-ink"
          >
            <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
            <span>{t('admin.modifier.negativeDeltaWarning')}</span>
          </div>
        ) : null}

        {group.modifiers.length === 0 ? (
          <p className="text-body-sm text-ink-soft">{t('admin.modifier.noOptions')}</p>
        ) : (
          <div className="divide-y divide-line rounded-sm border border-line">
            {group.modifiers.map((mod) => (
              <div
                key={mod.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
              >
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-body font-medium text-ink">{mod.name}</span>
                    {!mod.isActive ? (
                      <Chip status="inactive" label={t('admin.tables.statusInactive')} />
                    ) : null}
                    <span className="font-mono text-body-sm text-ink-soft">
                      {mod.priceDelta > 0
                        ? `+${formatMoney(toMoney(mod.priceDelta), locale)}`
                        : formatMoney(toMoney(mod.priceDelta), locale)}
                    </span>
                  </div>
                  {mod.ingredients.length > 0 ? (
                    <p className="text-caption text-ink-soft">
                      {mod.ingredients
                        .map((ing) => {
                          const name = ing.ingredientVariantLabel
                            ? `${ing.ingredientProductName} (${ing.ingredientVariantLabel})`
                            : ing.ingredientProductName
                          return ing.adjustType === 'REMOVE'
                            ? `REMOVE ${name}`
                            : `${ing.adjustType} ${ing.qty === null ? '' : formatQtyText(ing.qty, locale)} ${ing.uomCode} ${name}`
                        })
                        .join(' · ')}
                    </p>
                  ) : null}
                </div>

                {effectiveCanEdit ? (
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => onEditOption(mod)}
                  >
                    <PencilLine className="size-4" aria-hidden="true" />
                    <span>{t('admin.modifier.editOptionButton')}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`${t('admin.modifier.deleteOptionButton')} ${mod.name}`}
                    onClick={() => onDeleteOption(mod.id)}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              ) : null}
            </div>
          ))}
          </div>
        )}
      </div>
    </Card>
  )
}
