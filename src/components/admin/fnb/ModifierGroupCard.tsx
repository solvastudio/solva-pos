import { useTranslation } from 'react-i18next'
import { useTranslate } from '~/hooks/use-translate'
import { Button, Card, Chip, PencilLine, Plus, Store, Trash2, TriangleAlert, Unlink } from '~/components/ui'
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
  onBulkLink: () => void
  onUnlink: () => void
  onDeleteGroup: () => void
  onEditOption: (mod: ModifierView) => void
  onEditOutlets: (mod: ModifierView) => void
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
  onBulkLink,
  onUnlink,
  onDeleteGroup,
  onEditOption,
  onEditOutlets,
  onDeleteOption,
}: ModifierGroupCardProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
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
          {group.linkedProductCount > 1 ? (
            <span className="rounded-control bg-info-soft px-2 py-0.5 text-caption text-info-ink">
              {t('admin.modifier.sharedBadge', { count: group.linkedProductCount })}
            </span>
          ) : null}
        </div>

        {effectiveCanEdit || canUnlinkOnly ? (
          <div className="flex flex-wrap items-center gap-1">
            {effectiveCanEdit ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={onAddOption}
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
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onBulkLink}
                >
                  <span>{t('admin.modifier.bulkLinkButton')}</span>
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
                    {mod.unavailableOutletIds.length > 0 ? (
                      <span className="rounded-sm border border-warning-line bg-warning-soft px-1.5 py-0.5 text-caption text-warning-ink">
                        {t('admin.modifier.outletUnavailableBadge', {
                          count: mod.unavailableOutletIds.length,
                        })}
                      </span>
                    ) : null}
                    {group.selectionType === 'SINGLE' && mod.isDefault ? (
                      <span className="rounded-sm border border-info-line bg-info-soft px-1.5 py-0.5 text-caption text-info-ink">
                        {t('admin.modifier.defaultBadge')}
                      </span>
                    ) : null}
                    {group.selectionType === 'MULTI' && mod.maxQty > 1 ? (
                      <span className="rounded-sm border border-line bg-surface-sunken px-1.5 py-0.5 text-caption text-ink-soft">
                        {t('admin.modifier.maxQtyBadge', { count: mod.maxQty })}
                      </span>
                    ) : null}
                  </div>
                  {mod.ingredients.length > 0 ? (
                    <p className="text-caption text-ink-soft">
                      {mod.ingredients
                        .map((ing) => {
                          const name = ing.ingredientVariantLabel
                            ? `${ing.ingredientProductName} (${ing.ingredientVariantLabel})`
                            : ing.ingredientProductName
                          if (ing.adjustType === 'REPLACE') {
                            const to = ing.replacementVariantLabel
                              ? `${ing.replacementProductName} (${ing.replacementVariantLabel})`
                              : (ing.replacementProductName ?? '')
                            return t('admin.modifier.replaceSummary', {
                              from: name,
                              qty: ing.qty === null ? '' : formatQtyText(ing.qty, locale),
                              uom: ing.replacementUomCode ?? '',
                              to,
                            })
                          }
                          return ing.adjustType === 'REMOVE'
                            ? `REMOVE ${name}`
                            : `${ing.adjustType} ${ing.qty === null ? '' : formatQtyText(ing.qty, locale)} ${ing.uomCode} ${name}`
                        })
                        .join(' · ')}
                    </p>
                  ) : null}
                  {(mod.reduceExceedsRecipeSkuCount ?? 0) > 0 ? (
                    <p className="flex items-center gap-1 text-caption text-warning-ink">
                      <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {t('admin.modifier.reduceExceedsWarning', {
                          count: mod.reduceExceedsRecipeSkuCount ?? 0,
                        })}
                      </span>
                    </p>
                  ) : null}
                  {group.costVisible ? (
                    <p className="text-caption text-ink-soft">
                      {t('admin.modifier.costLabel')}{' '}
                      <span className="font-mono">
                        {mod.costDelta === null || mod.costDelta === undefined
                          ? t('admin.modifier.costUnknown')
                          : formatMoney(toMoney(mod.costDelta), locale)}
                      </span>
                      {' · '}
                      {t('admin.modifier.marginLabel')}{' '}
                      <span className="font-mono">
                        {mod.margin === null || mod.margin === undefined
                          ? t('admin.modifier.costUnknown')
                          : formatMoney(toMoney(mod.margin), locale)}
                      </span>
                    </p>
                  ) : null}
                  {group.costVisible && typeof mod.margin === 'number' && mod.margin < 0 ? (
                    <p className="flex items-center gap-1 text-caption text-warning-ink">
                      <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('admin.modifier.marginNegativeWarning')}</span>
                    </p>
                  ) : null}
                </div>

                {effectiveCanEdit ? (
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => onEditOutlets(mod)}
                  >
                    <Store className="size-4" aria-hidden="true" />
                    <span>{t('admin.modifier.outletButton')}</span>
                  </Button>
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
