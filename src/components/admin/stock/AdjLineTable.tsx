import type { Dispatch, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { SkuPickButton } from '~/components/admin/SkuPickButton'
import {
  Button,
  FieldError,
  IconButton,
  Plus,
  QtyInput,
  Segmented,
  Trash2,
} from '~/components/ui'
import type { SkuPickerOption } from '~/modules/catalog/shared'
import { directionForReason, type StockAdjustmentDirection } from '~/modules/inventory/shared'
import { emptyAdjLine, type AdjFormLine, type AdjFormState } from './adj-form-state'
import { lineSkuLabel } from './stock-shared'

export interface AdjLineTableProps {
  state: AdjFormState
  onChange: Dispatch<SetStateAction<AdjFormState>>
  onUpdateLine: (key: string, patch: Partial<AdjFormLine>) => void
  /** A line key changes the item of that line; null adds items. */
  onPickItem: (replaceKey: string | null) => void
  /** Absent when menu waste cannot be added here. */
  onAddWaste?: () => void
  skuById: ReadonlyMap<string, SkuPickerOption>
  remainingLines: number
  errors: { lines: boolean; qtyEmpty: boolean; direction: boolean }
}

export function AdjLineTable({
  state,
  onChange,
  onUpdateLine,
  onPickItem,
  onAddWaste,
  skuById,
  remainingLines,
  errors,
}: AdjLineTableProps) {
  const { t } = useTranslation()
  const fixedDir = directionForReason(state.reason)
  const dash = t('common.dash')

  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-control border border-line bg-surface">
        <div className="hidden grid-cols-[minmax(13rem,2.4fr)_minmax(6rem,0.9fr)_minmax(10rem,1.2fr)_2.5rem] items-center gap-3 border-b border-line bg-surface-subtle px-3 py-2 text-label-sm font-semibold text-ink-soft md:grid">
          <span>{t('admin.stock.colItem')}</span>
          <span>{t('admin.stock.gr.colQty')}</span>
          <span>{t('admin.stock.adj.colDirection')}</span>
          <span aria-hidden="true" />
        </div>

        {state.lines.map((line) => {
          const sku = skuById.get(line.skuId)
          const unitLabel = line.uomCode || sku?.baseUomCode || ''
          const menuSku = line.fromMenuSkuId ? skuById.get(line.fromMenuSkuId) : undefined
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
                <SkuPickButton
                  id={`adj-sku-${line.key}`}
                  ariaLabel={t('admin.stock.colItem')}
                  label={lineSkuLabel(skuById, line)}
                  placeholder={t('admin.skuPicker.pickItem')}
                  disabled={line.fromMenuSkuId !== null}
                  onClick={() => onPickItem(line.key)}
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
                  invalid={errors.qtyEmpty && line.skuId !== '' && line.qty.trim() === ''}
                  value={line.qty}
                  onChange={(next) => onUpdateLine(line.key, { qty: next })}
                />
              </div>

              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-label-sm font-medium text-ink-soft md:hidden">
                  {t('admin.stock.adj.colDirection')}
                </span>
                {fixedDir === null && !line.fromMenuSkuId ? (
                  <Segmented
                    size="sm"
                    className="w-full"
                    ariaLabel={`${t('admin.stock.adj.colDirection')} ${line.key}`}
                    options={[
                      { value: 'IN', label: t('admin.stock.adj.dirIn') },
                      { value: 'OUT', label: t('admin.stock.adj.dirOut') },
                    ]}
                    value={line.direction}
                    onChange={(v) => onUpdateLine(line.key, { direction: v as StockAdjustmentDirection })}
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
                    onChange((cur) => ({ ...cur, lines: cur.lines.filter((l) => l.key !== line.key) }))
                  }
                />
              </div>
            </div>
          )
        })}
      </div>

      {errors.lines ? <FieldError>{t('admin.stock.err.docNeedsLine')}</FieldError> : null}
      {errors.qtyEmpty ? (
        <FieldError>{t('validation.fieldRequired', { field: t('admin.stock.gr.colQty') })}</FieldError>
      ) : null}
      {errors.direction ? (
        <FieldError>{t('validation.selectRequired', { field: t('admin.stock.adj.colDirection') })}</FieldError>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          leadingIcon={<Plus className="size-4" aria-hidden="true" />}
          onClick={() => onChange((cur) => ({ ...cur, lines: [...cur.lines, emptyAdjLine()] }))}
        >
          {t('admin.stock.adj.addLine')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={remainingLines <= 0}
          leadingIcon={<Plus className="size-4" aria-hidden="true" />}
          onClick={() => onPickItem(null)}
        >
          {t('admin.stock.addItems')}
        </Button>
        {onAddWaste ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={onAddWaste}
          >
            {t('admin.stock.adj.wasteMenu')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
