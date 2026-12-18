import { useTranslation } from 'react-i18next'
import { Button, Dialog, Field, MoneyInput, QtyInput, Segmented } from '~/components/ui'
import { formatMoney, formatQtyText, toMoney, type LocaleId } from '~/lib/kernel'
import type { GrAdjustmentQtyMode } from '~/modules/inventory/shared'
import type { GraFormLine, GraFormState } from './gra-form-state'
import type { GraPostResultView } from './stock-doc-types'

function formatSignedMoney(amount: number, locale: LocaleId): string {
  const formatted = formatMoney(toMoney(amount), locale)
  return amount > 0 ? `+${formatted}` : formatted
}

function isNonZeroQtyText(raw: string): boolean {
  const trimmed = raw.trim()
  if (trimmed === '') return false
  const n = Number(trimmed)
  return Number.isNaN(n) || n !== 0
}

function useSignOptions() {
  const { t } = useTranslation()
  return [
    { value: 'PLUS', label: t('admin.stock.gra.signPlus') },
    { value: 'MINUS', label: t('admin.stock.gra.signMinus') },
  ]
}

/** Spreads one amount over the lines in proportion to their weight (BR-STK correction auto split). */
export function GraAutoSplitBar({
  reason,
  splitNegative,
  onSplitNegativeChange,
  splitAmount,
  onSplitAmountChange,
  disabled,
  onApply,
}: {
  reason: GraFormState['reason']
  splitNegative: boolean
  onSplitNegativeChange: (negative: boolean) => void
  splitAmount: number | null
  onSplitAmountChange: (amount: number | null) => void
  disabled: boolean
  onApply: () => void
}) {
  const { t } = useTranslation()
  const signOptions = useSignOptions()
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-control border border-line bg-surface-sunken/50 p-3">
      {reason === 'KOREKSI_HARGA' || reason === 'KOREKSI_PPN' ? (
        <Segmented
          size="sm"
          ariaLabel={t('admin.stock.gra.autoSplitAmount')}
          options={signOptions}
          value={splitNegative ? 'MINUS' : 'PLUS'}
          onChange={(v) => onSplitNegativeChange(v === 'MINUS')}
        />
      ) : null}
      <Field label={t('admin.stock.gra.autoSplitAmount')} htmlFor="gra-split-amount" className="min-w-44 flex-1">
        <MoneyInput
          id="gra-split-amount"
          ariaLabel={t('admin.stock.gra.autoSplitAmount')}
          value={splitAmount}
          onChange={onSplitAmountChange}
        />
      </Field>
      <Button
        variant="secondary"
        size="md"
        disabled={disabled}
        onClick={onApply}
      >
        {t('admin.stock.gra.autoSplit')}
      </Button>
    </div>
  )
}

/** The editable lines of a correction: a quantity layout for KOREKSI_QTY, an amount layout for the others. */
export function GraLinesTable({
  lines,
  reason,
  locale,
  skuInfo,
  onUpdateLine,
}: {
  lines: readonly GraFormLine[]
  reason: GraFormState['reason']
  locale: LocaleId
  skuInfo: (skuId: string) => { label: string; uomCode: string }
  onUpdateLine: (grLineId: string, patch: Partial<GraFormLine>) => void
}) {
  const { t } = useTranslation()
  const signOptions = useSignOptions()
  return (
    <div className="overflow-hidden rounded-control border border-line bg-surface">
      {reason === 'KOREKSI_QTY' ? (
        <div className="hidden grid-cols-[minmax(12rem,2fr)_minmax(6rem,0.9fr)_minmax(5.5rem,0.8fr)_minmax(5.5rem,0.8fr)_minmax(11rem,1.6fr)] items-center gap-3 border-b border-line bg-surface-subtle px-3 py-2 text-label-sm font-semibold text-ink-soft lg:grid">
          <span>{t('admin.stock.colItem')}</span>
          <span className="text-right">{t('admin.stock.gra.colNetQty')}</span>
          <span>{t('admin.stock.gra.colQtyDelta')}</span>
          <span>{t('admin.stock.gra.colBonusDelta')}</span>
          <span>{t('admin.stock.gra.colValueDelta')}</span>
        </div>
      ) : (
        <div className="hidden grid-cols-[minmax(13rem,2.2fr)_minmax(6.5rem,0.9fr)_minmax(12rem,1.6fr)] items-center gap-3 border-b border-line bg-surface-subtle px-3 py-2 text-label-sm font-semibold text-ink-soft md:grid">
          <span>{t('admin.stock.colItem')}</span>
          <span className="text-right">{t('admin.stock.gra.colNetQty')}</span>
          <span>
            {reason === 'KOREKSI_PPN' ? t('admin.stock.gra.colPpnDelta') : t('admin.stock.gra.colValueDelta')}
          </span>
        </div>
      )}

      {lines.map((line) => {
        const info = skuInfo(line.skuId)
        const qtyFilled = isNonZeroQtyText(line.qtyDelta)
        const paidBaseZero = Number(line.qtyBase) <= 0
        const showSign = reason === 'KOREKSI_HARGA' || reason === 'KOREKSI_QTY'
        const unitCode = line.baseUomCode || info.uomCode
        const netFormatted = formatQtyText(line.netQtyBase, locale)
        const netQtyText = unitCode ? `${netFormatted} ${unitCode}` : netFormatted

        if (reason === 'KOREKSI_QTY') {
          return (
            <div
              key={line.grLineId}
              className="grid grid-cols-1 gap-3 border-b border-line p-3.5 last:border-b-0 hover:bg-surface-hover/40 lg:grid-cols-[minmax(12rem,2fr)_minmax(6rem,0.9fr)_minmax(5.5rem,0.8fr)_minmax(5.5rem,0.8fr)_minmax(11rem,1.6fr)] lg:items-center lg:px-3 lg:py-2.5"
            >
              <span className="font-medium text-ink">{info.label}</span>
              <div className="flex items-center justify-between text-body-sm text-ink-soft lg:justify-end">
                <span className="lg:hidden">{`${t('admin.stock.gra.colNetQty')}:`}</span>
                <span className="font-mono tabular-nums text-ink">{netQtyText}</span>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <label
                  htmlFor={`gra-qd-${line.grLineId}`}
                  className="text-label-sm font-medium text-ink-soft lg:hidden"
                >
                  {t('admin.stock.gra.colQtyDelta')}
                </label>
                <QtyInput
                  id={`gra-qd-${line.grLineId}`}
                  ariaLabel={t('admin.stock.gra.colQtyDelta')}
                  value={line.qtyDelta}
                  onChange={(next) =>
                    onUpdateLine(line.grLineId, {
                      qtyDelta: next,
                      qtyMode: isNonZeroQtyText(next) ? line.qtyMode : null,
                    })
                  }
                />
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <label
                  htmlFor={`gra-qb-${line.grLineId}`}
                  className="text-label-sm font-medium text-ink-soft lg:hidden"
                >
                  {t('admin.stock.gra.colBonusDelta')}
                </label>
                <QtyInput
                  id={`gra-qb-${line.grLineId}`}
                  ariaLabel={t('admin.stock.gra.colBonusDelta')}
                  value={line.qtyBonusDelta}
                  onChange={(next) => onUpdateLine(line.grLineId, { qtyBonusDelta: next })}
                />
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-label-sm font-medium text-ink-soft lg:hidden">
                  {t('admin.stock.gra.colValueDelta')}
                </span>
                <div className="flex min-w-0 items-center gap-2">
                  <Segmented
                    size="sm"
                    className="shrink-0"
                    ariaLabel={`${t('admin.stock.gra.colValueDelta')} ${line.lineNo}`}
                    options={signOptions}
                    value={line.valueNegative ? 'MINUS' : 'PLUS'}
                    onChange={(v) => onUpdateLine(line.grLineId, { valueNegative: v === 'MINUS' })}
                  />
                  <MoneyInput
                    id={`gra-val-${line.grLineId}`}
                    className="min-w-0 flex-1"
                    ariaLabel={`${t('admin.stock.gra.colValueDelta')} ${info.label}`}
                    value={line.valueAbs}
                    onChange={(val) => onUpdateLine(line.grLineId, { valueAbs: val })}
                  />
                </div>
              </div>
              {qtyFilled ? (
                <div className="flex flex-col gap-1 border-t border-dashed border-line/80 pt-2 lg:col-span-full">
                  <span className="text-label font-medium text-ink">{t('admin.stock.gra.colQtyMode')}</span>
                  <Segmented
                    size="sm"
                    ariaLabel={t('admin.stock.gra.colQtyMode')}
                    options={[
                      {
                        value: 'UNIT_PRICE',
                        label: t('admin.stock.gra.modeUnitPrice'),
                        disabled: paidBaseZero,
                      },
                      { value: 'TOTAL', label: t('admin.stock.gra.modeTotal') },
                    ]}
                    value={line.qtyMode ?? ''}
                    onChange={(v) => onUpdateLine(line.grLineId, { qtyMode: v as GrAdjustmentQtyMode })}
                  />
                  {line.qtyMode ? (
                    <span className="text-caption text-ink-soft">
                      {line.qtyMode === 'UNIT_PRICE'
                        ? t('admin.stock.gra.modeUnitPriceHelp')
                        : t('admin.stock.gra.modeTotalHelp')}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
          )
        }

        return (
          <div
            key={line.grLineId}
            className="grid grid-cols-1 gap-3 border-b border-line p-3.5 last:border-b-0 hover:bg-surface-hover/40 md:grid-cols-[minmax(13rem,2.2fr)_minmax(6.5rem,0.9fr)_minmax(12rem,1.6fr)] md:items-center md:px-3 md:py-2.5"
          >
            <span className="font-medium text-ink">{info.label}</span>
            <div className="flex items-center justify-between text-body-sm text-ink-soft md:justify-end">
              <span className="md:hidden">{`${t('admin.stock.gra.colNetQty')}:`}</span>
              <span className="font-mono tabular-nums text-ink">{netQtyText}</span>
            </div>

            {reason === 'KOREKSI_PPN' ? (
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-label-sm font-medium text-ink-soft md:hidden">
                  {t('admin.stock.gra.colPpnDelta')}
                </span>
                <div className="flex min-w-0 items-center gap-2">
                  <Segmented
                    size="sm"
                    className="shrink-0"
                    disabled={!line.taxable}
                    ariaLabel={`${t('admin.stock.gra.colPpnDelta')} ${line.lineNo}`}
                    options={signOptions}
                    value={line.ppnNegative ? 'MINUS' : 'PLUS'}
                    onChange={(v) => onUpdateLine(line.grLineId, { ppnNegative: v === 'MINUS' })}
                  />
                  <MoneyInput
                    id={`gra-ppn-${line.grLineId}`}
                    className="min-w-0 flex-1"
                    disabled={!line.taxable}
                    ariaLabel={`${t('admin.stock.gra.colPpnDelta')} ${info.label}`}
                    value={line.ppnAbs}
                    onChange={(val) => onUpdateLine(line.grLineId, { ppnAbs: val })}
                  />
                </div>
              </div>
            ) : (
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-label-sm font-medium text-ink-soft md:hidden">
                  {t('admin.stock.gra.colValueDelta')}
                </span>
                <div className="flex min-w-0 items-center gap-2">
                  {showSign ? (
                    <Segmented
                      size="sm"
                      className="shrink-0"
                      ariaLabel={`${t('admin.stock.gra.colValueDelta')} ${line.lineNo}`}
                      options={signOptions}
                      value={line.valueNegative ? 'MINUS' : 'PLUS'}
                      onChange={(v) => onUpdateLine(line.grLineId, { valueNegative: v === 'MINUS' })}
                    />
                  ) : null}
                  <MoneyInput
                    id={`gra-val-${line.grLineId}`}
                    className="min-w-0 flex-1"
                    ariaLabel={`${t('admin.stock.gra.colValueDelta')} ${info.label}`}
                    value={line.valueAbs}
                    onChange={(val) => onUpdateLine(line.grLineId, { valueAbs: val })}
                  />
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** Confirmation with the stock/COGS split of each line before the correction is posted. */
export function GraPostDialog({
  previewResult,
  canViewCost,
  locale,
  posting,
  labelOf,
  onClose,
  onConfirm,
}: {
  previewResult: GraPostResultView | null
  canViewCost: boolean
  locale: LocaleId
  posting: boolean
  labelOf: (index: number, lineNo: number) => string
  onClose: () => void
  onConfirm: (id: string) => void
}) {
  const { t } = useTranslation()
  const dash = t('common.dash')
  return (
    <Dialog
      open={previewResult !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t('admin.stock.gra.postTitle')}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="md" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            size="md"
            loading={posting}
            onClick={() => previewResult && onConfirm(previewResult.id)}
          >
            {t('admin.stock.gra.postAction')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 text-body-sm">
        {canViewCost && previewResult ? (
          <div className="overflow-x-auto rounded-control border border-line">
            <table className="w-full text-left text-body-sm">
              <thead className="border-b border-line bg-surface-sunken text-caption text-ink-soft">
                <tr>
                  <th className="p-2">{t('admin.stock.colItem')}</th>
                  <th className="p-2 text-right">{t('admin.stock.gra.toStock')}</th>
                  <th className="p-2 text-right">{t('admin.stock.gra.toCogs')}</th>
                </tr>
              </thead>
              <tbody>
                {previewResult.lines.map((pl, idx) => {
                  const label = labelOf(idx, pl.lineNo)
                  return (
                    <tr key={pl.lineId} className="border-b border-line last:border-b-0">
                      <td className="p-2">{label}</td>
                      <td className="p-2 text-right font-mono tabular-nums">
                        {pl.stockValueDelta !== null ? formatSignedMoney(pl.stockValueDelta, locale) : dash}
                      </td>
                      <td className="p-2 text-right font-mono tabular-nums">
                        {pl.cogsDelta !== null ? formatSignedMoney(pl.cogsDelta, locale) : dash}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : null}
        <p className="text-ink-soft">{t('admin.stock.gra.postHelp')}</p>
      </div>
    </Dialog>
  )
}
