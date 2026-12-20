import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Chip, MoneyInput, StickyFooter, useToast } from '~/components/ui'
import { savePricesFn } from '~/functions/catalog/catalog-write.fn'

/** Unsaved price cells keyed `skuId:uomId:outletId|DEFAULT`, and the save of all of them. */
export function usePriceDrafts(savedQueryKey: QueryKey) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [drafts, setDrafts] = useState<Record<string, number>>({})
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const cellValue = (skuId: string, uomId: string, column: string, stored: number | null) => {
    const key = `${skuId}:${uomId}:${column}`
    return Object.hasOwn(drafts, key) ? drafts[key]! : stored
  }
  const isDirty = (skuId: string, uomId: string, column: string) =>
    Object.hasOwn(drafts, `${skuId}:${uomId}:${column}`)
  const setCell = (skuId: string, uomId: string, column: string, value: number | null) => {
    if (value === null) return
    setDrafts((prev) => ({ ...prev, [`${skuId}:${uomId}:${column}`]: value }))
  }

  const saveMut = useMutation({
    retry: 0,
    mutationFn: async () => {
      const entries = Object.entries(drafts).map(([key, price]) => {
        const [skuId, uomId, column] = key.split(':')
        return {
          skuId: skuId!,
          uomId: uomId!,
          outletId: column === 'DEFAULT' ? null : column!,
          price,
        }
      })
      return savePricesFn({ data: { entries } })
    },
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(t(res.errorKey as never))
        return
      }
      setErrorMsg(null)
      setDrafts({})
      queryClient.invalidateQueries({ queryKey: savedQueryKey })
      toast.show({ tone: 'success', message: t('admin.prices.saved') })
    },
    onError: (err) => setErrorMsg(err.message),
  })

  return { drafts, setDrafts, errorMsg, setErrorMsg, cellValue, isDirty, setCell, saveMut }
}

export type PriceDrafts = ReturnType<typeof usePriceDrafts>

export interface PriceGridRow {
  skuId: string
  uomId: string
  uomCode: string
  /** Content of the item column. */
  item: ReactNode
  /** Item name used in the accessible label of each price input. */
  ariaName: string
  defaultPrice: number | null
  outletPrices: Readonly<Record<string, number | null | undefined>>
  isOpenPrice: boolean
}

export interface PriceGridTableProps {
  rows: readonly PriceGridRow[]
  outlets: readonly { id: string; name: string }[]
  prices: PriceDrafts
  canEditDefault: boolean
  canEditOutlet: (outletId: string) => boolean
  className: string
}

/** One row per sellable unit, with the default price and one price column per outlet. */
export function PriceGridTable({
  rows,
  outlets,
  prices,
  canEditDefault,
  canEditOutlet,
  className,
}: PriceGridTableProps) {
  const { t } = useTranslation()
  const saving = prices.saveMut.isPending
  return (
    <div className={className}>
      <table className="w-full text-left text-body">
        <thead className="border-b border-line bg-surface-sunken text-caption font-semibold text-ink-soft">
          <tr>
            <th className="sticky left-0 bg-surface-sunken px-4 py-3">{t('admin.prices.colItem')}</th>
            <th className="px-4 py-3">{t('admin.prices.colUom')}</th>
            <th className="px-4 py-3">{t('admin.prices.colDefault')}</th>
            {outlets.map((o) => (
              <th key={o.id} className="px-4 py-3">
                {o.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => {
            const defVal = prices.cellValue(r.skuId, r.uomId, 'DEFAULT', r.defaultPrice)
            return (
              <tr key={`${r.skuId}:${r.uomId}`} className="align-top">
                <td className="sticky left-0 bg-surface px-4 py-2">{r.item}</td>
                <td className="px-4 py-2 font-mono text-ink-soft">{r.uomCode}</td>
                <td className="px-4 py-2">
                  <div className="flex flex-col gap-1">
                    <MoneyInput
                      value={defVal}
                      dirty={prices.isDirty(r.skuId, r.uomId, 'DEFAULT')}
                      disabled={!canEditDefault || saving}
                      ariaLabel={`${t('admin.prices.colDefault')} ${r.ariaName} ${r.uomCode}`}
                      onChange={(v) => prices.setCell(r.skuId, r.uomId, 'DEFAULT', v)}
                    />
                    {defVal === null && !r.isOpenPrice ? (
                      <Chip
                        status="stock_estimate_low"
                        size="sm"
                        label={t('admin.prices.unsetChip')}
                        className="self-start"
                      />
                    ) : null}
                  </div>
                </td>
                {outlets.map((o) => (
                  <td key={o.id} className="px-4 py-2">
                    <MoneyInput
                      value={prices.cellValue(r.skuId, r.uomId, o.id, r.outletPrices[o.id] ?? null)}
                      dirty={prices.isDirty(r.skuId, r.uomId, o.id)}
                      disabled={!canEditOutlet(o.id) || saving}
                      ariaLabel={`${o.name} ${r.ariaName} ${r.uomCode}`}
                      onChange={(v) => prices.setCell(r.skuId, r.uomId, o.id, v)}
                    />
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** Save / discard bar, shown only while there are unsaved cells. */
export function PriceSaveFooter({ prices }: { prices: PriceDrafts }) {
  const { t } = useTranslation()
  const dirtyCount = Object.keys(prices.drafts).length
  if (dirtyCount === 0) return null
  return (
    <StickyFooter
      message={t('admin.prices.dirtySummary', { count: dirtyCount })}
      actions={
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={prices.saveMut.isPending}
            onClick={() => prices.setDrafts({})}
          >
            {t('admin.prices.discard')}
          </Button>
          <Button type="button" loading={prices.saveMut.isPending} onClick={() => prices.saveMut.mutate()}>
            {t('admin.prices.saveAll')}
          </Button>
        </>
      }
    />
  )
}
