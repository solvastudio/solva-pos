import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Checkbox, Field, IconButton, Input, MoneyInput, QtyInput, Segmented, Select, Trash2 } from '~/components/ui'
import type { GrCostLineResult } from '~/modules/inventory/shared'
import { grLinePricePair, unitChangePatch, type DiscountKind, type GrFormLine } from './gr-form-state'
import { skuSelectOptions, type useSkuOptions } from './stock-shared'

type SkuOption = ReturnType<typeof useSkuOptions>[number]

export const GR_TABLE_COLS_WITH_COST =
  'lg:grid-cols-[minmax(10rem,2.1fr)_minmax(5rem,0.7fr)_minmax(5rem,0.8fr)_minmax(5rem,0.8fr)_minmax(7.5rem,1.1fr)_minmax(7.5rem,1.1fr)_minmax(12rem,1.6fr)_minmax(5.5rem,0.9fr)_3rem_minmax(5.5rem,0.9fr)_2.5rem]'

export const GR_TABLE_COLS_NO_COST =
  'lg:grid-cols-[minmax(10rem,2.2fr)_minmax(5rem,0.7fr)_minmax(5rem,0.8fr)_minmax(5rem,0.8fr)_minmax(7.5rem,1.1fr)_minmax(7.5rem,1.1fr)_minmax(12rem,1.65fr)_minmax(5.5rem,0.95fr)_3rem_2.5rem]'

export interface DiscountFieldProps {
  label: string
  kind: DiscountKind
  pct: string
  nominal: number | null
  compact?: boolean
  /** Rupiah amount the discount resolves to, shown next to the input (document discount, DESIGN SCR-A06). */
  amountText?: string | null
  onKindChange: (kind: DiscountKind) => void
  onPctChange: (pct: string) => void
  onNominalChange: (value: number | null) => void
}

/**
 * One discount input with a percent / nominal switch (DESIGN CMP-07); an empty input means no discount.
 * Switching the unit clears the typed value, since a percent and an amount are not interchangeable.
 */
export function DiscountField({
  label,
  kind,
  pct,
  nominal,
  compact = false,
  amountText = null,
  onKindChange,
  onPctChange,
  onNominalChange,
}: DiscountFieldProps) {
  const { t } = useTranslation()
  const [unit, setUnit] = useState<'PERCENT' | 'NOMINAL'>(kind === 'NOMINAL' ? 'NOMINAL' : 'PERCENT')
  const shownUnit = kind === 'NONE' ? unit : kind

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className={compact ? 'text-label-sm font-medium text-ink-soft lg:hidden' : 'text-label font-medium text-ink'}>
        {label}
      </span>
      <div className="flex min-w-0 items-center gap-2">
        {shownUnit === 'PERCENT' ? (
          <Input
            controlSize="md"
            className="min-w-0 flex-1"
            aria-label={`${label} %`}
            inputMode="decimal"
            value={kind === 'PERCENT' ? pct : ''}
            onChange={(e) => {
              onPctChange(e.target.value)
              onKindChange(e.target.value.trim() === '' ? 'NONE' : 'PERCENT')
            }}
          />
        ) : (
          <MoneyInput
            className="min-w-0 flex-1"
            ariaLabel={`${label} ${t('common.currencyPrefix')}`}
            value={kind === 'NOMINAL' ? nominal : null}
            onChange={(v) => {
              onNominalChange(v)
              onKindChange(v === null ? 'NONE' : 'NOMINAL')
            }}
          />
        )}
        <Segmented
          size="sm"
          className="shrink-0"
          ariaLabel={label}
          options={[
            { value: 'PERCENT', label: '%' },
            { value: 'NOMINAL', label: t('common.currencyPrefix') },
          ]}
          value={shownUnit}
          onChange={(v) => {
            if (v === shownUnit) return
            setUnit(v as 'PERCENT' | 'NOMINAL')
            onPctChange('')
            onNominalChange(null)
            onKindChange('NONE')
          }}
        />
        {amountText ? (
          <span className="shrink-0 font-mono text-body-sm tabular-nums text-ink-soft">{amountText}</span>
        ) : null}
      </div>
    </div>
  )
}

export interface GrLineEditorProps {
  line: GrFormLine
  skus: readonly SkuOption[]
  preview: GrCostLineResult | undefined
  manualAlloc: boolean
  canRemove: boolean
  canViewCost: boolean
  duplicateOfLineNo?: number
  formatMoney: (n: number) => string
  onChange: (patch: Partial<GrFormLine>) => void
  onRemove: () => void
}

/** One editable goods receipt line formatted as a desktop table row / mobile card (DESIGN SCR-A15). */
export function GrLineEditor({
  line,
  skus,
  preview,
  manualAlloc,
  canRemove,
  canViewCost,
  duplicateOfLineNo,
  formatMoney,
  onChange,
  onRemove,
}: GrLineEditorProps) {
  const { t } = useTranslation()
  const sku = skus.find((s) => s.skuId === line.skuId)
  // A deactivated SKU is missing from `skus`; the draft's saved label keeps its item and unit visible.
  const savedSku = !sku && line.savedSku?.skuId === line.skuId ? line.savedSku : undefined
  const dash = t('common.dash')
  const gridCols = canViewCost ? GR_TABLE_COLS_WITH_COST : GR_TABLE_COLS_NO_COST
  const price = grLinePricePair(line)

  return (
    <div
      className={`grid grid-cols-1 gap-3 border-b border-line p-3.5 last:border-b-0 hover:bg-surface-hover/40 lg:items-center lg:gap-2.5 lg:px-3 lg:py-2.5 ${gridCols}`}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`gr-sku-${line.key}`} className="text-label-sm font-medium text-ink-soft lg:hidden">
          {t('admin.stock.colItem')}
        </label>
        <Select
          id={`gr-sku-${line.key}`}
          size="md"
          ariaLabel={t('admin.stock.colItem')}
          options={[
            { value: '', label: t('admin.stock.chooseItem') },
            ...skuSelectOptions(skus, line),
          ]}
          value={line.skuId}
          onValueChange={(v) => onChange({ skuId: v, uomId: '', uomCode: '', taxable: null })}
        />
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`gr-uom-${line.key}`} className="text-label-sm font-medium text-ink-soft lg:hidden">
          {t('admin.stock.gr.colUnit')}
        </label>
        <Select
          id={`gr-uom-${line.key}`}
          size="md"
          ariaLabel={t('admin.stock.gr.colUnit')}
          disabled={!sku}
          options={
            sku
              ? sku.uoms.map((u) => ({ value: u.uomId, label: u.uomCode }))
              : savedSku
                ? [{ value: line.uomId, label: savedSku.uomCode }]
                : []
          }
          value={line.uomId || sku?.baseUomId || ''}
          onValueChange={(v) => {
            const u = sku?.uoms.find((x) => x.uomId === v)
            if (u && v !== (line.uomId || sku?.baseUomId)) onChange(unitChangePatch(u.uomId, u.uomCode))
          }}
        />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:contents">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`gr-qty-${line.key}`} className="text-label-sm font-medium text-ink-soft lg:hidden">
            {t('admin.stock.gr.colQty')}
          </label>
          <QtyInput
            id={`gr-qty-${line.key}`}
            ariaLabel={t('admin.stock.gr.colQty')}
            value={line.qty}
            onChange={(v) => onChange({ qty: v })}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`gr-bonus-${line.key}`} className="text-label-sm font-medium text-ink-soft lg:hidden">
            {t('admin.stock.gr.colBonus')}
          </label>
          <QtyInput
            id={`gr-bonus-${line.key}`}
            ariaLabel={t('admin.stock.gr.colBonus')}
            value={line.qtyBonus}
            onChange={(v) => onChange({ qtyBonus: v })}
          />
        </div>
      </div>

      {/* Either value may be typed; the other follows (DESIGN SCR-A06). Leaving a derived value unchanged
          (e.g. tabbing through) must not switch which one is typed. */}
      <div className="grid grid-cols-2 gap-3 lg:contents">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`gr-unit-${line.key}`} className="text-label-sm font-medium text-ink-soft lg:hidden">
            {t('admin.stock.gr.priceUnit')}
          </label>
          <MoneyInput
            id={`gr-unit-${line.key}`}
            className="w-full min-w-0"
            ariaLabel={t('admin.stock.gr.priceUnit')}
            value={price.unitCost}
            onChange={(val) => {
              if (line.priceMode === 'UNIT' || val !== price.unitCost) {
                onChange({ priceMode: 'UNIT', unitCost: val, lineValue: null })
              }
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`gr-gross-${line.key}`} className="text-label-sm font-medium text-ink-soft lg:hidden">
            {t('admin.stock.gr.colGross')}
          </label>
          <MoneyInput
            id={`gr-gross-${line.key}`}
            className="w-full min-w-0"
            ariaLabel={t('admin.stock.gr.colGross')}
            value={price.lineValue}
            onChange={(val) => {
              if (line.priceMode === 'TOTAL' || val !== price.lineValue) {
                onChange({ priceMode: 'TOTAL', lineValue: val, unitCost: null })
              }
            }}
          />
        </div>
      </div>

      <div className="min-w-0">
        <DiscountField
          compact
          label={t('admin.stock.gr.colDiscount')}
          kind={line.discountKind}
          pct={line.discountPct}
          nominal={line.discountInput}
          onKindChange={(v) => onChange({ discountKind: v })}
          onPctChange={(v) => onChange({ discountPct: v })}
          onNominalChange={(v) => onChange({ discountInput: v })}
        />
      </div>

      <div className="flex items-center justify-between text-body-sm lg:justify-end">
        <span className="text-caption text-ink-soft lg:hidden">{`${t('admin.stock.gr.colNet')}:`}</span>
        <span className="font-mono font-medium tabular-nums text-ink">
          {preview ? formatMoney(preview.lineNet) : dash}
        </span>
      </div>

      <div className="flex items-center lg:justify-center">
        <Checkbox
          id={`gr-tax-${line.key}`}
          label={t('admin.stock.gr.colTaxable')}
          checked={line.taxable ?? (sku?.taxable ?? true)}
          onCheckedChange={(checked) => onChange({ taxable: checked })}
          className="[&>label]:lg:sr-only lg:gap-0"
        />
      </div>

      {canViewCost ? (
        <div className="flex items-center justify-between text-body-sm lg:justify-end">
          <span className="text-caption text-ink-soft lg:hidden">{`${t('admin.stock.gr.colCost')}:`}</span>
          <span className="font-mono font-semibold tabular-nums text-ink">
            {preview ? formatMoney(preview.costValue) : dash}
          </span>
        </div>
      ) : null}

      <div className="flex justify-end lg:justify-center">
        <IconButton
          label={t('admin.stock.removeLine')}
          icon={<Trash2 className="size-4" aria-hidden="true" />}
          variant="danger-ghost"
          size="md"
          disabled={!canRemove}
          onClick={onRemove}
        />
      </div>

      {duplicateOfLineNo ? (
        <p className="text-caption text-warning-ink lg:col-span-full" role="status">
          {t('admin.stock.gr.duplicateLine', { lineNo: duplicateOfLineNo })}
        </p>
      ) : null}

      {manualAlloc ? (
        <div className="grid grid-cols-1 gap-3 border-t border-dashed border-line/80 pt-2.5 sm:grid-cols-2 lg:col-span-full">
          <Field label={t('admin.stock.gr.colAllocDiscount')} htmlFor={`gr-alloc-d-${line.key}`}>
            <MoneyInput
              id={`gr-alloc-d-${line.key}`}
              value={line.manualDocDiscountAlloc}
              onChange={(val) => onChange({ manualDocDiscountAlloc: val })}
            />
          </Field>
          <Field label={t('admin.stock.gr.colAllocCharge')} htmlFor={`gr-alloc-c-${line.key}`}>
            <MoneyInput
              id={`gr-alloc-c-${line.key}`}
              value={line.manualChargeAlloc}
              onChange={(val) => onChange({ manualChargeAlloc: val })}
            />
          </Field>
        </div>
      ) : null}
    </div>
  )
}
