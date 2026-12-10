import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import {
  Button,
  Field,
  IconButton,
  Input,
  MoneyInput,
  Plus,
  Segmented,
  Switch,
  Trash2,
} from '~/components/ui'
import { formatQtyText } from '~/lib/kernel'
import { DiscountField } from './GrLineEditor'
import {
  emptyGrCharge,
  type GrFormCharge,
  type GrFormState,
  type previewGrCosts,
} from './gr-form-state'

export interface GrAdjustmentsFieldsProps {
  state: GrFormState
  updateState: (updater: (cur: GrFormState) => GrFormState) => void
  updateCharge: (key: string, patch: Partial<GrFormCharge>) => void
  preview: ReturnType<typeof previewGrCosts>
  fmt: (amount: number) => string
  supplierIsPkp: boolean
  ppnRate: string | null
  suggestedPpn: number | null
  ppnSwitchHint: string | null
}

/** Document discount, extra charges, PPN and allocation mode of a goods receipt. */
export function GrAdjustmentsFields({
  state,
  updateState,
  updateCharge,
  preview,
  fmt,
  supplierIsPkp,
  ppnRate,
  suggestedPpn,
  ppnSwitchHint,
}: GrAdjustmentsFieldsProps) {
  const { t } = useTranslation()
  const { locale } = useLang()

  return (
    <div className="grid grid-cols-1 gap-4 border-t border-line pt-4 md:grid-cols-2 md:items-start">
      <div className="min-w-0">
        <DiscountField
          label={t('admin.stock.gr.docDiscount')}
          kind={state.docDiscountKind}
          pct={state.docDiscountPct}
          nominal={state.docDiscountInput}
          amountText={
            state.docDiscountKind !== 'NONE' && preview.ok ? fmt(preview.typedDocDiscountAmount) : null
          }
          onKindChange={(v) => updateState((s) => ({ ...s, docDiscountKind: v }))}
          onPctChange={(v) => updateState((s) => ({ ...s, docDiscountPct: v }))}
          onNominalChange={(v) => updateState((s) => ({ ...s, docDiscountInput: v }))}
        />
      </div>

      <div className="flex flex-col gap-2.5 rounded-control border border-line/80 bg-surface-subtle/50 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-label font-medium text-ink">{t('admin.stock.gr.charges')}</span>
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<Plus className="size-4" aria-hidden="true" />}
            disabled={state.charges.length >= 20}
            onClick={() => updateState((s) => ({ ...s, charges: [...s.charges, emptyGrCharge()] }))}
          >
            {t('admin.stock.gr.addCharge')}
          </Button>
        </div>
        {state.charges.map((ch) => (
          <div key={ch.key} className="grid grid-cols-1 gap-2 md:grid-cols-[2fr_1fr_auto] md:items-center">
            <Input
              controlSize="md"
              className="w-full"
              aria-label={t('admin.stock.gr.chargeLabel')}
              placeholder={t('admin.stock.gr.chargeLabel')}
              maxLength={60}
              value={ch.label}
              onChange={(e) => updateCharge(ch.key, { label: e.target.value })}
            />
            <MoneyInput
              ariaLabel={t('admin.stock.gr.charges')}
              value={ch.amount}
              onChange={(val) => updateCharge(ch.key, { amount: val })}
            />
            <IconButton
              label={t('admin.stock.removeLine')}
              icon={<Trash2 className="size-4" aria-hidden="true" />}
              variant="danger-ghost"
              size="md"
              onClick={() =>
                updateState((s) => ({ ...s, charges: s.charges.filter((c) => c.key !== ch.key) }))
              }
            />
          </div>
        ))}
      </div>

      {supplierIsPkp || (state.ppnAmount ?? 0) !== 0 || state.pricesIncludePpn ? (
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
          <Field
            label={t('admin.stock.gr.ppnAmount')}
            htmlFor="gr-ppn"
            className="min-w-0 sm:w-56 sm:shrink-0"
            hint={
              supplierIsPkp && ppnRate !== null && suggestedPpn !== null && (state.ppnAmount ?? 0) === suggestedPpn
                ? t('admin.stock.gr.ppnSuggested', { rate: formatQtyText(ppnRate, locale) })
                : undefined
            }
          >
            <MoneyInput
              id="gr-ppn"
              value={state.ppnAmount}
              onChange={(val) => updateState((s) => ({ ...s, ppnAmount: val }))}
            />
          </Field>
          {supplierIsPkp || state.pricesIncludePpn ? (
            <div className="flex min-w-0 flex-col gap-1.5">
              {/* Invisible copy of the PPN field label keeps the switch centred on the input beside it. */}
              <span aria-hidden="true" className="invisible hidden text-label font-medium sm:block">
                {t('admin.stock.gr.ppnAmount')}
              </span>
              <div className="flex items-center sm:h-control-md">
                <Switch
                  id="gr-prices-include-ppn"
                  label={t('admin.stock.gr.pricesIncludePpn')}
                  checked={state.pricesIncludePpn}
                  disabled={ppnRate === null && !state.pricesIncludePpn}
                  onCheckedChange={(v) => updateState((s) => ({ ...s, pricesIncludePpn: v }))}
                />
              </div>
              {ppnSwitchHint ? <p className="text-caption text-ink-soft">{ppnSwitchHint}</p> : null}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="hidden md:block" />
      )}

      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="text-label font-medium text-ink">{t('admin.stock.gr.allocMode')}</span>
        <Segmented
          size="sm"
          className="w-full"
          ariaLabel={t('admin.stock.gr.allocMode')}
          options={[
            { value: 'AUTO', label: t('admin.stock.gr.allocAuto') },
            { value: 'MANUAL', label: t('admin.stock.gr.allocManual') },
          ]}
          value={state.allocMode}
          onChange={(v) => updateState((s) => ({ ...s, allocMode: v as 'AUTO' | 'MANUAL' }))}
        />
      </div>
    </div>
  )
}
