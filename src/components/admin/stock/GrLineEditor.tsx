import { useTranslation } from 'react-i18next'
import { Checkbox, Field, IconButton, Input, MoneyInput, Segmented, Select, Trash2 } from '~/components/ui'
import type { GrCostLineResult } from '~/modules/inventory/shared'
import type { DiscountKind, GrFormLine } from './gr-form-state'
import type { useSkuOptions } from './stock-shared'

type SkuOption = ReturnType<typeof useSkuOptions>[number]

export const GR_TABLE_COLS_WITH_COST =
  'lg:grid-cols-[minmax(11.5rem,2.1fr)_minmax(4.5rem,0.7fr)_minmax(4.5rem,0.7fr)_minmax(9.75rem,1.45fr)_minmax(9.75rem,1.45fr)_3.25rem_minmax(5.5rem,0.9fr)_minmax(5.5rem,0.9fr)_2.5rem]'

export const GR_TABLE_COLS_NO_COST =
  'lg:grid-cols-[minmax(11.5rem,2.2fr)_minmax(4.5rem,0.75fr)_minmax(4.5rem,0.75fr)_minmax(9.75rem,1.5fr)_minmax(9.75rem,1.5fr)_3.25rem_minmax(5.5rem,0.95fr)_2.5rem]'

const COMPACT_SEG_CLS = 'w-full [&_button]:h-7 [&_button]:px-2 [&_button]:text-caption'

export interface DiscountFieldProps {
  label: string
  kind: DiscountKind
  pct: string
  nominal: number | null
  compact?: boolean
  onKindChange: (kind: DiscountKind) => void
  onPctChange: (pct: string) => void
  onNominalChange: (value: number | null) => void
}

/** Discount picker shared by GR lines and the GR document: none, percent, or nominal amount. */
export function DiscountField({
  label,
  kind,
  pct,
  nominal,
  compact = false,
  onKindChange,
  onPctChange,
  onNominalChange,
}: DiscountFieldProps) {
  const { t } = useTranslation()
  if (compact) {
    return (
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="text-label-sm font-medium text-ink-soft lg:hidden">{label}</span>
        <Segmented
          size="sm"
          className={COMPACT_SEG_CLS}
          ariaLabel={label}
          options={[
            { value: 'NONE', label: t('admin.stock.gr.discountNone') },
            { value: 'PERCENT', label: '%' },
            { value: 'NOMINAL', label: t('common.currencyPrefix') },
          ]}
          value={kind}
          onChange={(v) => onKindChange(v as DiscountKind)}
        />
        {kind === 'PERCENT' ? (
          <Input
            controlSize="md"
            className="w-full min-w-0"
            aria-label={`${label} %`}
            inputMode="decimal"
            suffix="%"
            value={pct}
            onChange={(e) => onPctChange(e.target.value)}
          />
        ) : null}
        {kind === 'NOMINAL' ? (
          <MoneyInput
            className="w-full min-w-0"
            ariaLabel={`${label} ${t('common.currencyPrefix')}`}
            value={nominal}
            onChange={onNominalChange}
          />
        ) : null}
      </div>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-label font-medium text-ink">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap">
        <Segmented
          size="sm"
          className="shrink-0"
          ariaLabel={label}
          options={[
            { value: 'NONE', label: t('admin.stock.gr.discountNone') },
            { value: 'PERCENT', label: '%' },
            { value: 'NOMINAL', label: t('common.currencyPrefix') },
          ]}
          value={kind}
          onChange={(v) => onKindChange(v as DiscountKind)}
        />
        {kind === 'PERCENT' ? (
          <Input
            controlSize="md"
            className="min-w-0 flex-1"
            aria-label={`${label} %`}
            inputMode="decimal"
            suffix="%"
            value={pct}
            onChange={(e) => onPctChange(e.target.value)}
          />
        ) : null}
        {kind === 'NOMINAL' ? (
          <MoneyInput
            className="min-w-0 flex-1"
            ariaLabel={`${label} ${t('common.currencyPrefix')}`}
            value={nominal}
            onChange={onNominalChange}
          />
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
  formatMoney,
  onChange,
  onRemove,
}: GrLineEditorProps) {
  const { t } = useTranslation()
  const sku = skus.find((s) => s.skuId === line.skuId)
  const unitLabel = line.uomCode || sku?.baseUomCode || ''
  const dash = t('common.dash')
  const gridCols = canViewCost ? GR_TABLE_COLS_WITH_COST : GR_TABLE_COLS_NO_COST

  return (
    <div
      className={`grid grid-cols-1 gap-3 border-b border-line p-3.5 last:border-b-0 hover:bg-surface-hover/40 lg:items-center lg:gap-2.5 lg:px-3 lg:py-2.5 ${gridCols}`}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex items-center justify-between gap-2 lg:hidden">
          <label htmlFor={`gr-sku-${line.key}`} className="text-label-sm font-medium text-ink-soft">
            {t('admin.stock.colItem')}
          </label>
          {unitLabel ? (
            <span className="rounded-xs border border-line bg-surface-sunken px-1.5 py-0.5 text-caption font-medium text-ink-soft">
              {t('admin.stock.lineUnit', { uom: unitLabel })}
            </span>
          ) : null}
        </div>
        <Select
          id={`gr-sku-${line.key}`}
          size="md"
          ariaLabel={t('admin.stock.colItem')}
          options={[
            { value: '', label: t('admin.stock.chooseItem') },
            ...skus.map((s) => ({ value: s.skuId, label: `${s.skuCode} — ${s.productName}` })),
          ]}
          value={line.skuId}
          onValueChange={(v) => onChange({ skuId: v, uomId: '', uomCode: '', taxable: null })}
        />
        {unitLabel ? (
          <span className="hidden text-caption text-ink-muted lg:inline">
            {t('admin.stock.lineUnit', { uom: unitLabel })}
          </span>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:contents">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`gr-qty-${line.key}`} className="text-label-sm font-medium text-ink-soft lg:hidden">
            {t('admin.stock.gr.colQty')}
          </label>
          <Input
            id={`gr-qty-${line.key}`}
            controlSize="md"
            className="w-full"
            aria-label={t('admin.stock.gr.colQty')}
            inputMode="decimal"
            value={line.qty}
            onChange={(e) => onChange({ qty: e.target.value })}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`gr-bonus-${line.key}`} className="text-label-sm font-medium text-ink-soft lg:hidden">
            {t('admin.stock.gr.colBonus')}
          </label>
          <Input
            id={`gr-bonus-${line.key}`}
            controlSize="md"
            className="w-full"
            aria-label={t('admin.stock.gr.colBonus')}
            inputMode="decimal"
            value={line.qtyBonus}
            onChange={(e) => onChange({ qtyBonus: e.target.value })}
          />
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="text-label-sm font-medium text-ink-soft lg:hidden">{t('admin.stock.gr.colGross')}</span>
        <Segmented
          size="sm"
          className={COMPACT_SEG_CLS}
          ariaLabel={t('admin.stock.gr.colGross')}
          options={[
            { value: 'UNIT', label: t('admin.stock.gr.priceUnit') },
            { value: 'TOTAL', label: t('admin.stock.gr.priceTotal') },
          ]}
          value={line.priceMode}
          onChange={(v) => onChange({ priceMode: v as 'UNIT' | 'TOTAL' })}
        />
        <MoneyInput
          className="w-full min-w-0"
          ariaLabel={line.priceMode === 'UNIT' ? t('admin.stock.gr.priceUnit') : t('admin.stock.gr.priceTotal')}
          value={line.priceMode === 'UNIT' ? line.unitCost : line.lineValue}
          onChange={(val) => onChange(line.priceMode === 'UNIT' ? { unitCost: val } : { lineValue: val })}
        />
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

      <div className="flex items-center lg:justify-center">
        <Checkbox
          id={`gr-tax-${line.key}`}
          label={t('admin.stock.gr.colTaxable')}
          checked={line.taxable ?? (sku?.taxable ?? true)}
          onCheckedChange={(checked) => onChange({ taxable: checked })}
          className="[&>label]:lg:sr-only lg:gap-0"
        />
      </div>

      <div className="flex items-center justify-between text-body-sm lg:justify-end">
        <span className="text-caption text-ink-soft lg:hidden">{`${t('admin.stock.gr.colNet')}:`}</span>
        <span className="font-mono font-medium tabular-nums text-ink">
          {preview ? formatMoney(preview.lineNet) : dash}
        </span>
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
