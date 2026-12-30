import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ShowInactiveOutlets, useVisibleOutlets } from '~/components/admin/inactive-outlets'
import {
  Button,
  Chip,
  Copy,
  Dialog,
  EmptyState,
  Field,
  Input,
  MoneyInput,
  Percent,
  Select,
  Tag,
} from '~/components/ui'
import { increasePricePercent, type PriceMatrixResult } from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'
import { PriceGridTable, PriceSaveFooter, usePriceDrafts } from './price-grid'

export interface PriceMatrixProps {
  tenantSlug: string
  data: PriceMatrixResult
}

export function PriceMatrix({ tenantSlug, data }: PriceMatrixProps) {
  const { t } = useTranslation()
  const idPrefix = useId()
  const prices = usePriceDrafts(qk.priceMatrix(tenantSlug))
  const { drafts, setDrafts, errorMsg, setErrorMsg, setCell, saveMut } = prices
  const cellVal = prices.cellValue
  const shown = useVisibleOutlets(data.outlets)
  const [copyOpen, setCopyOpen] = useState(false)
  const [copyFromChoice, setCopyFrom] = useState<string>('DEFAULT')
  const [copyToChoice, setCopyTo] = useState<string>('')
  const [incOpen, setIncOpen] = useState(false)
  const [incChoice, setIncTarget] = useState<string>(data.canEditDefault ? 'DEFAULT' : '')
  const [incPercent, setIncPercent] = useState('5')
  const [mobileChoice, setMobileOutletId] = useState<string>(data.canEditDefault ? 'DEFAULT' : '')
  // A choice that is hidden again must not keep receiving prices.
  const firstShownId = shown.visible[0]?.id ?? ''
  const pick = (id: string, fallback: string) =>
    id === 'DEFAULT' || shown.visible.some((o) => o.id === id) ? id : fallback
  const copyFrom = pick(copyFromChoice, 'DEFAULT')
  const copyTo = pick(copyToChoice, firstShownId)
  const incTarget = pick(incChoice, data.canEditDefault ? 'DEFAULT' : firstShownId)
  const mobileOutletId = pick(mobileChoice, data.canEditDefault ? 'DEFAULT' : firstShownId)
  function applyCopy() {
    if (!copyTo || copyTo === copyFrom) {
      setCopyOpen(false)
      return
    }
    const next = { ...drafts }
    for (const row of data.rows) {
      const srcVal =
        copyFrom === 'DEFAULT'
          ? cellVal(row.skuId, row.uomId, 'DEFAULT', row.defaultPrice)
          : cellVal(row.skuId, row.uomId, copyFrom, row.outletPrices[copyFrom] ?? null)
      if (srcVal !== null) {
        next[`${row.skuId}:${row.uomId}:${copyTo}`] = srcVal
      }
    }
    setDrafts(next)
    setCopyOpen(false)
  }

  function applyPercent() {
    if (!incTarget) {
      setIncOpen(false)
      return
    }
    const next = { ...drafts }
    for (const row of data.rows) {
      const base =
        incTarget === 'DEFAULT'
          ? cellVal(row.skuId, row.uomId, 'DEFAULT', row.defaultPrice)
          : cellVal(row.skuId, row.uomId, incTarget, row.outletPrices[incTarget] ?? null)
      if (base !== null) {
        try {
          next[`${row.skuId}:${row.uomId}:${incTarget}`] = increasePricePercent(base, incPercent)
        } catch {
          setErrorMsg(t('admin.prices.increasePercentLabel'))
          return
        }
      }
    }
    setDrafts(next)
    setIncOpen(false)
  }

  const targetOptions = [
    ...(data.canEditDefault
      ? [{ value: 'DEFAULT', label: t('admin.prices.copyDefaultSource') }]
      : []),
    ...shown.visible.map((o) => ({ value: o.id, label: o.name })),
  ]

  if (data.rows.length === 0) {
    return (
      <EmptyState
        icon={<Tag className="size-10" />}
        title={t('admin.prices.emptyTitle')}
        description={t('admin.prices.emptyDesc')}
      />
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-body text-ink-soft">{t('admin.prices.auditNote')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <ShowInactiveOutlets state={shown} />
          <Button type="button" size="sm" variant="secondary" onClick={() => setCopyOpen(true)}>
            <Copy className="size-4" />
            {t('admin.prices.copyFromAction')}
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => setIncOpen(true)}>
            <Percent className="size-4" />
            {t('admin.prices.increasePercentAction')}
          </Button>
        </div>
      </div>

      {errorMsg ? (
        <p role="alert" className="text-body text-danger-ink">
          {errorMsg}
        </p>
      ) : null}

      {/* Mobile: select one outlet first */}
      <div className="flex flex-col gap-3 md:hidden">
        <Field label={t('admin.prices.mobileOutletLabel')} htmlFor={`${idPrefix}-mobile-outlet`}>
          <Select
            id={`${idPrefix}-mobile-outlet`}
            value={mobileOutletId}
            onValueChange={setMobileOutletId}
            options={targetOptions}
          />
        </Field>
        {data.rows.map((r) => {
          const initial =
            mobileOutletId === 'DEFAULT' ? r.defaultPrice : (r.outletPrices[mobileOutletId] ?? null)
          const current = cellVal(r.skuId, r.uomId, mobileOutletId, initial)
          const isDirty = Object.hasOwn(drafts, `${r.skuId}:${r.uomId}:${mobileOutletId}`)
          const editable = mobileOutletId !== 'DEFAULT' || data.canEditDefault
          return (
            <div
              key={`${r.skuId}:${r.uomId}`}
              className="flex flex-col gap-2 rounded-md border border-line bg-surface p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="font-medium text-ink">{r.productName}</p>
                  <p className="font-mono text-caption text-ink-soft">
                    {r.skuCode} · {r.uomCode}
                  </p>
                </div>
                {current === null && r.defaultPrice === null && !r.isOpenPrice ? (
                  <Chip status="stock_estimate_low" label={t('admin.prices.unsetChip')} />
                ) : null}
              </div>
              <MoneyInput
                value={current}
                dirty={isDirty}
                disabled={!editable || saveMut.isPending}
                ariaLabel={`${r.skuCode} ${r.uomCode}`}
                onChange={(v) => setCell(r.skuId, r.uomId, mobileOutletId, v)}
              />
            </div>
          )
        })}
      </div>

      {/* Desktop matrix */}
      <PriceGridTable
        rows={data.rows.map((r) => ({
          skuId: r.skuId,
          uomId: r.uomId,
          uomCode: r.uomCode,
          item: (
            <>
              <p className="font-medium text-ink">{r.productName}</p>
              <p className="font-mono text-caption text-ink-soft">
                {r.skuCode}
                {r.variantLabel ? ` · ${r.variantLabel}` : ''}
              </p>
            </>
          ),
          ariaName: r.skuCode,
          defaultPrice: r.defaultPrice,
          outletPrices: r.outletPrices,
          isOpenPrice: r.isOpenPrice,
        }))}
        outlets={shown.visible}
        prices={prices}
        canEditDefault={data.canEditDefault}
        canEditOutlet={() => true}
        className="hidden overflow-x-auto rounded-md border border-line bg-surface md:block"
      />

      <PriceSaveFooter prices={prices} />

      <Dialog open={copyOpen} onOpenChange={setCopyOpen} title={t('admin.prices.copyDialogTitle')}>
        <div className="flex flex-col gap-3">
          <Field label={t('admin.prices.copySourceLabel')} htmlFor={`${idPrefix}-copy-source`}>
            <Select
              id={`${idPrefix}-copy-source`}
              value={copyFrom}
              onValueChange={setCopyFrom}
              options={targetOptions}
            />
          </Field>
          <Field label={t('admin.prices.copyTargetLabel')} htmlFor={`${idPrefix}-copy-target`}>
            <Select
              id={`${idPrefix}-copy-target`}
              value={copyTo}
              onValueChange={setCopyTo}
              options={targetOptions.filter((o) => o.value !== copyFrom)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCopyOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="button" onClick={applyCopy}>
              {t('admin.prices.copyApply')}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={incOpen}
        onOpenChange={setIncOpen}
        title={t('admin.prices.increaseDialogTitle')}
      >
        <div className="flex flex-col gap-3">
          <Field label={t('admin.prices.increaseTargetLabel')} htmlFor={`${idPrefix}-inc-target`}>
            <Select
              id={`${idPrefix}-inc-target`}
              value={incTarget}
              onValueChange={setIncTarget}
              options={targetOptions}
            />
          </Field>
          <Field label={t('admin.prices.increasePercentLabel')} htmlFor={`${idPrefix}-inc-pct`}>
            <Input
              id={`${idPrefix}-inc-pct`}
              value={incPercent}
              onChange={(e) => setIncPercent(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setIncOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="button" onClick={applyPercent}>
              {t('admin.prices.increaseApply')}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}
