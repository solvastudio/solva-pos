import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { Dialog } from '~/components/ui/Dialog'
import { CircleAlert, Minus } from '~/components/ui/icons'
import { useLang } from '~/hooks/use-lang'
import { formatMoney, formatQtyText } from '~/lib/kernel'
import type { ChosenProduct } from './chosen-products'
import { SearchBar } from './SearchBar'
import type { SellCatalogItem } from './types'

// shortcut: only the first 50 matches are listed; add windowing if staff need to browse more.
const MAX_RESULTS = 50

export interface ProductSearchDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  query: string
  onQueryChange: (query: string) => void
  onSubmit: () => void
  /** Omit to hide the camera button. */
  onScanned?: (code: string) => void
  results: readonly SellCatalogItem[]
  onSelect: (item: SellCatalogItem) => void
  errorMessage: string | null
  chosen: ReadonlyMap<string, ChosenProduct>
  /** Omit to hide the "remove one" button. */
  onRemoveOne?: (lineId: string) => void
  summary: string
}

export function ProductSearchDialog({
  open,
  onOpenChange,
  query,
  onQueryChange,
  onSubmit,
  onScanned,
  results,
  onSelect,
  errorMessage,
  chosen,
  onRemoveOne,
  summary,
}: ProductSearchDialogProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const trimmed = query.trim()

  function priceText(item: SellCatalogItem): string {
    if (item.price.kind === 'PRICE') return formatMoney(item.price.price, locale)
    return t(item.price.kind === 'OPEN_PRICE' ? 'pos.sell.openPriceBadge' : 'pos.sell.noPriceBadge')
  }

  function metaText(item: SellCatalogItem): string {
    return [
      item.skus.length > 1 ? t('pos.sell.variantCount', { count: item.skus.length }) : null,
      item.baseUom?.code ?? null,
      item.product.track_stock && item.stockQty !== null
        ? t('pos.sell.stockBadge', { qty: formatQtyText(item.stockQty, locale) })
        : null,
    ]
      .filter(Boolean)
      .join(' · ')
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('pos.search.title')}
      variant="fullscreen"
      onOpenAutoFocus={(event) => {
        // The first control is the close button; the field is what the staff came for.
        event.preventDefault()
        inputRef.current?.focus()
      }}
      footer={
        <div className="flex w-full items-center justify-between gap-3 compact:hidden">
          <span className="min-w-0 truncate text-label font-semibold text-ink tabular-nums">{summary}</span>
          <Button type="button" variant="primary" size="lg" onClick={() => onOpenChange(false)}>
            {t('pos.search.done')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-2">
        <div className="sticky top-0 z-sticky flex flex-col gap-2 bg-surface py-1">
          <SearchBar
            ref={inputRef}
            value={query}
            onChange={onQueryChange}
            onSubmitSearch={onSubmit}
            onCameraScanned={onScanned}
          />
          {errorMessage ? (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-card border border-danger-line bg-danger-soft px-3 py-2 text-body text-danger-ink"
            >
              <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          ) : null}
        </div>

        {!trimmed ? (
          <p className="py-6 text-center text-body text-ink-soft">{t('pos.search.hint')}</p>
        ) : results.length === 0 ? (
          <p className="py-6 text-center text-body text-ink-soft">
            {t('pos.sell.emptySearch', { query: trimmed })}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {results.slice(0, MAX_RESULTS).map((item) => {
              const picked = chosen.get(item.product.id)
              return (
                <li key={item.product.id} className="flex items-center gap-2 py-1">
                  <button
                    type="button"
                    disabled={item.price.kind === 'NO_PRICE'}
                    onClick={() => {
                      onSelect(item)
                      // Ready for the next product: typing replaces the query.
                      inputRef.current?.select()
                    }}
                    className="flex min-h-control-lg min-w-0 flex-1 items-center justify-between gap-3 rounded-control px-1 py-2 text-left hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:text-ink-soft"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-body font-semibold text-ink">{item.product.name}</span>
                      <span className="truncate text-caption text-ink-soft">{metaText(item)}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end">
                      <span className="font-mono text-label font-semibold tabular-nums text-ink">
                        {priceText(item)}
                      </span>
                      {picked ? (
                        <span className="text-caption font-medium text-action">
                          {picked.qty !== null
                            ? t('pos.search.chosenQty', { qty: formatQtyText(picked.qty, locale) })
                            : t('pos.search.chosenMixed')}
                        </span>
                      ) : null}
                    </span>
                  </button>
                  {picked?.lineId && onRemoveOne ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="md"
                      aria-label={t('pos.cart.qtyDecrease')}
                      onClick={() => onRemoveOne(picked.lineId!)}
                    >
                      <Minus className="size-4" aria-hidden="true" />
                    </Button>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}

        {trimmed && results.length > MAX_RESULTS ? (
          <p className="py-2 text-center text-caption text-ink-soft">{t('pos.search.moreResults')}</p>
        ) : null}
      </div>
    </Dialog>
  )
}
