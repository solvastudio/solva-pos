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
    <div className="flex flex-col gap-1.5">
      <span className="text-label font-medium text-ink">{label}</span>
      <div className="flex items-center gap-2">
        <Segmented
          size="sm"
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
          <Input aria-label={`${label} %`} inputMode="decimal" value={pct} onChange={(e) => onPctChange(e.target.value)} />
        ) : null}
        {kind === 'NOMINAL' ? (
          <MoneyInput ariaLabel={`${label} ${t('common.currencyPrefix')}`} value={nominal} onChange={onNominalChange} />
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
    <div className="flex flex-col gap-3 rounded-control border border-line bg-surface-sunken/40 p-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[2fr_1fr_1fr_auto]">
        <Field label={t('admin.stock.colItem')} htmlFor={`gr-sku-${line.key}`}>
          <Select
            id={`gr-sku-${line.key}`}
            options={[
              { value: '', label: t('admin.stock.chooseItem') },
              ...skus.map((s) => ({ value: s.skuId, label: `${s.skuCode} — ${s.productName}` })),
            ]}
            value={line.skuId}
            onValueChange={(v) => onChange({ skuId: v, uomId: '', uomCode: '', taxable: null })}
          />
          {unitLabel ? (
            <span className="mt-1 text-caption text-ink-muted">{t('admin.stock.lineUnit', { uom: unitLabel })}</span>
          ) : null}
        </Field>
        <Field label={t('admin.stock.gr.colQty')} htmlFor={`gr-qty-${line.key}`}>
          <Input
            id={`gr-qty-${line.key}`}
            inputMode="decimal"
            value={line.qty}
            onChange={(e) => onChange({ qty: e.target.value })}
          />
        </Field>
        <Field label={t('admin.stock.gr.colBonus')} htmlFor={`gr-bonus-${line.key}`}>
          <Input
            id={`gr-bonus-${line.key}`}
            inputMode="decimal"
            value={line.qtyBonus}
            onChange={(e) => onChange({ qtyBonus: e.target.value })}
          />
        </Field>
        <div className="flex items-end">
          <IconButton
            label={t('admin.stock.removeLine')}
            icon={<Trash2 className="size-4" aria-hidden="true" />}
            variant="danger-ghost"
            disabled={!canRemove}
            onClick={onRemove}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-label font-medium text-ink">{t('admin.stock.gr.colGross')}</span>
          <div className="flex items-center gap-2">
            <Segmented
              size="sm"
              ariaLabel={t('admin.stock.gr.colGross')}
              options={[
                { value: 'UNIT', label: t('admin.stock.gr.priceUnit') },
                { value: 'TOTAL', label: t('admin.stock.gr.priceTotal') },
              ]}
              value={line.priceMode}
              onChange={(v) => onChange({ priceMode: v as 'UNIT' | 'TOTAL' })}
            />
            <MoneyInput
              ariaLabel={line.priceMode === 'UNIT' ? t('admin.stock.gr.priceUnit') : t('admin.stock.gr.priceTotal')}
              value={line.priceMode === 'UNIT' ? line.unitCost : line.lineValue}
              onChange={(val) => onChange(line.priceMode === 'UNIT' ? { unitCost: val } : { lineValue: val })}
            />
          </div>
        </div>

        <DiscountField
          label={t('admin.stock.gr.colDiscount')}
          kind={line.discountKind}
          pct={line.discountPct}
          nominal={line.discountInput}
          onKindChange={(v) => onChange({ discountKind: v })}
          onPctChange={(v) => onChange({ discountPct: v })}
          onNominalChange={(v) => onChange({ discountInput: v })}
        />

        <div className="flex items-end">
          <Checkbox
            id={`gr-tax-${line.key}`}
            label={t('admin.stock.gr.colTaxable')}
            checked={line.taxable ?? (sku?.taxable ?? true)}
            onCheckedChange={(checked) => onChange({ taxable: checked })}
          />
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4 text-body-sm">
          <div>
            <span className="block text-caption text-ink-soft">{t('admin.stock.gr.colNet')}</span>
            <span className="font-mono font-medium tabular-nums">{preview ? formatMoney(preview.lineNet) : dash}</span>
          </div>
          {canViewCost ? (
            <div>
              <span className="block text-caption text-ink-soft">{t('admin.stock.gr.colCost')}</span>
              <span className="font-mono font-medium tabular-nums">
                {preview ? formatMoney(preview.costValue) : dash}
              </span>
            </div>
          ) : null}
        </div>
      </div>

      {manualAlloc ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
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
