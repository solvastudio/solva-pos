import { useTranslation } from 'react-i18next'
import { Checkbox, Field, IconButton, Input, MoneyInput, Segmented, Select, Trash2 } from '~/components/ui'
import type { GrCostLineResult } from '~/modules/inventory/shared'
import type { DiscountKind, GrFormLine } from './gr-form-state'
import type { useSkuOptions } from './stock-shared'

type SkuOption = ReturnType<typeof useSkuOptions>[number]

export interface DiscountFieldProps {
  label: string
  kind: DiscountKind
  pct: string
  nominal: number | null
  onKindChange: (kind: DiscountKind) => void
  onPctChange: (pct: string) => void
  onNominalChange: (value: number | null) => void
}

/** Discount picker shared by GR lines and the GR document: none, percent, or nominal amount. */
export function DiscountField({ label, kind, pct, nominal, onKindChange, onPctChange, onNominalChange }: DiscountFieldProps) {
  const { t } = useTranslation()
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

/** One editable goods receipt line with its cost preview (DESIGN SCR-A15). */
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
  return (
    <div className="flex flex-col gap-3 rounded-control border border-line bg-surface-sunken/35 p-3.5">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
        <div className="flex min-w-0 flex-col gap-1.5 md:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={`gr-sku-${line.key}`} className="text-label font-medium text-ink">
              {t('admin.stock.colItem')}
            </label>
            {unitLabel ? (
              <span className="rounded-xs border border-line bg-surface px-1.5 py-0.5 text-caption font-medium text-ink-soft">
                {t('admin.stock.lineUnit', { uom: unitLabel })}
              </span>
            ) : null}
          </div>
          <Select
            id={`gr-sku-${line.key}`}
            size="md"
            options={[
              { value: '', label: t('admin.stock.chooseItem') },
              ...skus.map((s) => ({ value: s.skuId, label: `${s.skuCode} — ${s.productName}` })),
            ]}
            value={line.skuId}
            onValueChange={(v) => onChange({ skuId: v, uomId: '', uomCode: '', taxable: null })}
          />
        </div>
        <Field label={t('admin.stock.gr.colQty')} htmlFor={`gr-qty-${line.key}`} className="min-w-0 md:col-span-3">
          <Input
            id={`gr-qty-${line.key}`}
            controlSize="md"
            className="w-full"
            inputMode="decimal"
            value={line.qty}
            onChange={(e) => onChange({ qty: e.target.value })}
          />
        </Field>
        <Field label={t('admin.stock.gr.colBonus')} htmlFor={`gr-bonus-${line.key}`} className="min-w-0 md:col-span-2">
          <Input
            id={`gr-bonus-${line.key}`}
            controlSize="md"
            className="w-full"
            inputMode="decimal"
            value={line.qtyBonus}
            onChange={(e) => onChange({ qtyBonus: e.target.value })}
          />
        </Field>
        <div className="flex justify-end md:col-span-1">
          <IconButton
            label={t('admin.stock.removeLine')}
            icon={<Trash2 className="size-4" aria-hidden="true" />}
            variant="danger-ghost"
            size="md"
            disabled={!canRemove}
            onClick={onRemove}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
        <div className="flex min-w-0 flex-col gap-1.5 md:col-span-5">
          <span className="text-label font-medium text-ink">{t('admin.stock.gr.colGross')}</span>
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap">
            <Segmented
              size="sm"
              className="shrink-0"
              ariaLabel={t('admin.stock.gr.colGross')}
              options={[
                { value: 'UNIT', label: t('admin.stock.gr.priceUnit') },
                { value: 'TOTAL', label: t('admin.stock.gr.priceTotal') },
              ]}
              value={line.priceMode}
              onChange={(v) => onChange({ priceMode: v as 'UNIT' | 'TOTAL' })}
            />
            <MoneyInput
              className="min-w-0 flex-1"
              ariaLabel={line.priceMode === 'UNIT' ? t('admin.stock.gr.priceUnit') : t('admin.stock.gr.priceTotal')}
              value={line.priceMode === 'UNIT' ? line.unitCost : line.lineValue}
              onChange={(val) => onChange(line.priceMode === 'UNIT' ? { unitCost: val } : { lineValue: val })}
            />
          </div>
        </div>

        <div className="min-w-0 md:col-span-5">
          <DiscountField
            label={t('admin.stock.gr.colDiscount')}
            kind={line.discountKind}
            pct={line.discountPct}
            nominal={line.discountInput}
            onKindChange={(v) => onChange({ discountKind: v })}
            onPctChange={(v) => onChange({ discountPct: v })}
            onNominalChange={(v) => onChange({ discountInput: v })}
          />
        </div>

        <div className="flex items-center md:col-span-2 md:h-control-md">
          <Checkbox
            id={`gr-tax-${line.key}`}
            label={t('admin.stock.gr.colTaxable')}
            checked={line.taxable ?? (sku?.taxable ?? true)}
            onCheckedChange={(checked) => onChange({ taxable: checked })}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-4 border-t border-line/70 pt-2.5 text-body-sm">
        {manualAlloc ? (
          <div className="grid min-w-60 flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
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

        <div className="ml-auto flex flex-wrap items-center gap-6">
          <div className="flex items-baseline gap-2">
            <span className="text-caption text-ink-soft">{t('admin.stock.gr.colNet')}</span>
            <span className="font-mono font-medium tabular-nums text-ink">
              {preview ? formatMoney(preview.lineNet) : dash}
            </span>
          </div>
          {canViewCost ? (
            <div className="flex items-baseline gap-2">
              <span className="text-caption text-ink-soft">{t('admin.stock.gr.colCost')}</span>
              <span className="font-mono font-semibold tabular-nums text-ink">
                {preview ? formatMoney(preview.costValue) : dash}
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
