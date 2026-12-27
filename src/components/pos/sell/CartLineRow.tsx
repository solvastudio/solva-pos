import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { cn } from '~/lib/cn'
import { formatMoney, formatQtyText, parseQtyLocale, type Money } from '~/lib/kernel'
import { Minus, PencilLine, Percent, Plus, Trash2 } from '~/components/ui/icons'
import type { CartLine, CartMutationErrorCode } from '~/pos/domain/cart'
import type { SellSkuUomOption } from './types'
import { UomChip } from './UomChip'

export interface CartLineRowProps {
  line: CartLine
  lineNet: Money
  lineDiscount: Money
  selected: boolean
  uomOptions: readonly SellSkuUomOption[]
  onSelect: () => void
  onIncrement: () => void
  onDecrement: () => void
  onSetQty: (qtyInput: string) => CartMutationErrorCode | null
  onChangeUom: (option: SellSkuUomOption) => CartMutationErrorCode | null
  onOpenPriceEdit: () => void
  onOpenDiscount: () => void
  onRemove: () => void
}

export function CartLineRow({
  line,
  lineNet,
  lineDiscount,
  selected,
  uomOptions,
  onSelect,
  onIncrement,
  onDecrement,
  onSetQty,
  onChangeUom,
  onOpenPriceEdit,
  onOpenDiscount,
  onRemove,
}: CartLineRowProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const rowRef = useRef<HTMLDivElement | null>(null)
  const [qtyDraft, setQtyDraft] = useState<string>(() => formatQtyText(line.qty, locale))
  const [qtyError, setQtyError] = useState<string | null>(null)

  useEffect(() => {
    setQtyDraft(formatQtyText(line.qty, locale))
    setQtyError(null)
  }, [line.qty, locale])

  useEffect(() => {
    if (selected && typeof rowRef.current?.scrollIntoView === 'function') {
      rowRef.current.scrollIntoView({ block: 'nearest' })
    }
  }, [selected])

  function commitQty() {
    const trimmed = qtyDraft.trim()
    if (trimmed === formatQtyText(line.qty, locale)) return
    const parsed = parseQtyLocale(trimmed, locale)
    if (!parsed.ok) {
      // Keep the typed text so the cashier can fix it (DESIGN CMP-03 Kuantitas).
      setQtyError(parsed.error === 'DOT_DECIMAL' ? t('common.qty.dotDecimal') : t('pos.cart.qtyErrorInvalid'))
      return
    }
    const err = onSetQty(parsed.qty)
    if (err) {
      setQtyError(
        err === 'FRACTION_NOT_ALLOWED'
          ? t('pos.cart.qtyErrorFraction')
          : t('pos.cart.qtyErrorInvalid'),
      )
      setQtyDraft(formatQtyText(line.qty, locale))
    } else {
      setQtyError(null)
    }
  }

  return (
    <div
      ref={rowRef}
      role="listitem"
      onClick={onSelect}
      className={cn(
        'flex flex-col gap-1.5 rounded-card border p-2.5 transition-colors',
        selected
          ? 'border-action bg-surface ring-1 ring-action/20'
          : 'border-line bg-surface hover:border-line-strong',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-body font-semibold leading-tight text-ink">{line.itemName}</div>
          {line.variantLabel ? (
            <div className="truncate text-caption leading-tight text-ink-soft">{line.variantLabel}</div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <span className="font-mono text-body font-semibold text-ink tabular-nums">
            {formatMoney(lineNet, locale)}
          </span>
          <button
            type="button"
            aria-label={t('pos.cart.removeLine')}
            onClick={(e) => {
              e.stopPropagation()
              onRemove()
            }}
            className="flex size-7 shrink-0 items-center justify-center rounded-control text-ink-soft hover:bg-danger-soft hover:text-danger-ink"
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          <UomChip
            currentUomId={line.uomId ?? ''}
            currentUomCode={line.uomCode}
            options={uomOptions}
            onSelectUom={(opt) => {
              const err = onChangeUom(opt)
              if (err === 'FRACTION_NOT_ALLOWED') {
                setQtyError(t('pos.cart.qtyErrorFraction'))
              } else {
                setQtyError(null)
              }
            }}
          />

          {line.isOpenPrice ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onOpenPriceEdit()
              }}
              className="inline-flex items-center gap-1 rounded-full border border-action bg-surface-sunken px-2 py-0.5 font-mono text-caption font-medium text-action tabular-nums hover:bg-surface"
            >
              <PencilLine className="size-3" aria-hidden="true" />
              <span>{formatMoney(line.unitPrice, locale)}</span>
            </button>
          ) : (
            <span className="font-mono text-caption text-ink-soft tabular-nums">
              {formatMoney(line.unitPrice, locale)}
            </span>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onOpenDiscount()
            }}
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-caption font-medium transition-colors',
              lineDiscount > 0
                ? 'border-warning-line bg-warning-soft text-warning-ink'
                : 'border-line bg-surface-sunken text-ink-soft hover:text-ink',
            )}
          >
            <Percent className="size-3" aria-hidden="true" />
            <span>
              {lineDiscount > 0
                ? `-${formatMoney(lineDiscount, locale)}`
                : t('pos.cart.discountButton')}
            </span>
          </button>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            aria-label={t('pos.cart.qtyDecrease')}
            onClick={onDecrement}
            className="flex h-8 w-8 items-center justify-center rounded-control border border-line bg-surface-sunken text-ink transition-colors hover:bg-surface"
          >
            <Minus className="size-3.5" aria-hidden="true" />
          </button>

          <input
            type="text"
            inputMode="decimal"
            aria-label={t('pos.cart.qtyLabel')}
            aria-invalid={qtyError !== null || undefined}
            value={qtyDraft}
            onChange={(e) => setQtyDraft(e.target.value)}
            onBlur={commitQty}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                commitQty()
              }
            }}
            className="h-8 w-11 rounded-control border border-line bg-surface text-center font-mono text-body-lg font-semibold text-ink tabular-nums focus:border-action focus:ring-2 focus:ring-focus-ring focus:outline-none wide:text-body"
          />

          <button
            type="button"
            aria-label={t('pos.cart.qtyIncrease')}
            onClick={onIncrement}
            className="flex h-8 w-8 items-center justify-center rounded-control border border-line bg-surface-sunken text-ink transition-colors hover:bg-surface"
          >
            <Plus className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {qtyError ? (
        <div role="alert" className="text-caption text-danger-ink">
          {qtyError}
        </div>
      ) : null}
    </div>
  )
}
