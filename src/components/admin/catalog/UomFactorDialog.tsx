import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTranslate } from '~/hooks/use-translate'
import { Button, Dialog, Field, MoneyInput, QTY_INPUT_INVALID, QtyInput, useToast } from '~/components/ui'
import { saveSkuUomsFn } from '~/functions/catalog/catalog-write.fn'
import { cmpQty, formatMoney, parseQty, toMoney, type LocaleId } from '~/lib/kernel'
import {
  normalizePositiveFactor,
  proportionalUomPrice,
  type OutletSummaryView,
  type PriceEntryView,
} from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'

export function formatFactor(raw: string): string {
  return raw.includes('.') ? raw.replace(/\.?0+$/, '') : raw
}

export interface UomFactorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tenantSlug: string
  productId: string
  skuUom: { id: string; skuId: string; uomId: string; conversionFactor: string }
  uomCode: string
  prices: readonly PriceEntryView[]
  outlets: readonly OutletSummaryView[]
  canEditDefaultPrice: boolean
}

interface FactorPriceRow {
  key: string
  outletId: string | null
  label: string
  currentPrice: number
}

export function UomFactorDialog({
  open,
  onOpenChange,
  tenantSlug,
  productId,
  skuUom,
  uomCode,
  prices,
  outlets,
  canEditDefaultPrice,
}: UomFactorDialogProps) {
  const { t, i18n } = useTranslation()
  const translate = useTranslate()
  const locale: LocaleId = i18n.language === 'en' ? 'en-US' : 'id-ID'
  const toast = useToast()
  const queryClient = useQueryClient()
  const idPrefix = useId()

  const priceRows = useMemo<FactorPriceRow[]>(() => {
    const matching = prices.filter(
      (p) => p.skuId === skuUom.skuId && p.uomId === skuUom.uomId,
    )
    const rows: FactorPriceRow[] = []
    if (canEditDefaultPrice) {
      const def = matching.find((p) => p.outletId === null)
      if (def) {
        rows.push({
          key: 'NULL',
          outletId: null,
          label: t('admin.catalog.factorDialog.defaultPrice'),
          currentPrice: def.price,
        })
      }
    }
    const byOutletId = new Map<string, PriceEntryView>()
    for (const p of matching) {
      if (p.outletId !== null) byOutletId.set(p.outletId, p)
    }
    for (const o of outlets) {
      const entry = byOutletId.get(o.id)
      if (entry) {
        rows.push({
          key: o.id,
          outletId: o.id,
          label: o.name,
          currentPrice: entry.price,
        })
      }
    }
    return rows
  }, [prices, skuUom.skuId, skuUom.uomId, canEditDefaultPrice, outlets, t])

  const initialFactor = formatFactor(skuUom.conversionFactor)
  const [factorInput, setFactorInput] = useState(initialFactor)
  const [priceDrafts, setPriceDrafts] = useState<Record<string, number>>(() =>
    Object.fromEntries(priceRows.map((r) => [r.key, r.currentPrice])),
  )
  const [manualEdited, setManualEdited] = useState<Set<string>>(() => new Set())
  const [serverError, setServerError] = useState<string | null>(null)

  const trimmedFactor = factorInput.trim()
  const factorValid = normalizePositiveFactor(trimmedFactor) !== null
  const isSameFactor =
    factorValid && cmpQty(parseQty(trimmedFactor), parseQty(skuUom.conversionFactor)) === 0

  function handleFactorChange(rawNext: string) {
    setFactorInput(rawNext)
    const trimmedNext = rawNext.trim()
    if (normalizePositiveFactor(trimmedNext) === null) return
    setPriceDrafts((prev) => {
      const next = { ...prev }
      for (const row of priceRows) {
        if (manualEdited.has(row.key)) continue
        next[row.key] = proportionalUomPrice(
          row.currentPrice,
          skuUom.conversionFactor,
          trimmedNext,
        )
      }
      return next
    })
  }

  const mut = useMutation({
    retry: 0,
    mutationFn: saveSkuUomsFn,
    onSuccess: (res) => {
      if (!res.ok) {
        setServerError(translate(res.errorKey, res.errorParams))
        return
      }
      setServerError(null)
      queryClient.invalidateQueries({ queryKey: qk.productDetail(tenantSlug, productId) })
      queryClient.invalidateQueries({ queryKey: qk.priceMatrix(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.catalog.saved') })
      onOpenChange(false)
    },
    onError: (err) => setServerError(err.message),
  })

  function handleSave() {
    if (!factorValid || isSameFactor) return
    const priceUpdates = priceRows
      .map((row) => ({
        outletId: row.outletId,
        price: priceDrafts[row.key] ?? row.currentPrice,
        changed: (priceDrafts[row.key] ?? row.currentPrice) !== row.currentPrice,
      }))
      .filter((item) => item.changed)
      .map(({ outletId, price }) => ({ outletId, price }))

    mut.mutate({
      data: {
        action: 'update',
        id: skuUom.id,
        conversionFactor: trimmedFactor,
        ...(priceUpdates.length > 0 ? { priceUpdates } : {}),
      },
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('admin.catalog.factorDialog.title', { uom: uomCode })}
      size="md"
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={mut.isPending}
            onClick={() => onOpenChange(false)}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            disabled={!factorValid || isSameFactor}
            loading={mut.isPending}
            onClick={handleSave}
          >
            {t('admin.catalog.factorDialog.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {serverError ? (
          <p role="alert" className="text-body text-danger-ink">
            {serverError}
          </p>
        ) : null}

        <Field
          label={t('admin.catalog.factorDialog.newFactor')}
          htmlFor={`${idPrefix}-factor`}
          error={!factorValid ? t('admin.catalog.factorDialog.invalidFactor') : undefined}
        >
          <QtyInput
            id={`${idPrefix}-factor`}
            value={factorInput}
            invalid={!factorValid || factorInput === QTY_INPUT_INVALID}
            hideParseError
            onChange={(next) => handleFactorChange(next)}
          />
        </Field>

        {priceRows.length > 0 ? (
          <div className="overflow-x-auto rounded-sm border border-line">
            <table className="w-full text-left text-body">
              <thead className="border-b border-line bg-surface-sunken text-caption font-semibold text-ink-soft">
                <tr>
                  <th className="px-3 py-2">{t('admin.catalog.factorDialog.colOutlet')}</th>
                  <th className="px-3 py-2">{t('admin.catalog.factorDialog.colCurrent')}</th>
                  <th className="px-3 py-2">{t('admin.catalog.factorDialog.colNew')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {priceRows.map((row) => (
                  <tr key={row.key}>
                    <td className="px-3 py-2 text-ink">{row.label}</td>
                    <td className="px-3 py-2 font-mono text-ink-soft tabular-nums">
                      {formatMoney(toMoney(row.currentPrice), locale)}
                    </td>
                    <td className="px-3 py-2">
                      <MoneyInput
                        ariaLabel={`${row.label} ${t('admin.catalog.factorDialog.colNew')}`}
                        value={priceDrafts[row.key] ?? row.currentPrice}
                        onChange={(val) => {
                          setManualEdited((prev) => {
                            const next = new Set(prev)
                            next.add(row.key)
                            return next
                          })
                          setPriceDrafts((prev) => ({
                            ...prev,
                            [row.key]: val ?? row.currentPrice,
                          }))
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        <p className="text-caption text-ink-soft">{t('admin.catalog.factorDialog.hint')}</p>
      </div>
    </Dialog>
  )
}
