import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { Button } from '~/components/ui/Button'
import { Dialog } from '~/components/ui/Dialog'
import { ChevronDown, ChevronUp, Percent, ShoppingCart, User } from '~/components/ui/icons'
import { cn } from '~/lib/cn'
import { formatMoney, toMoney } from '~/lib/kernel'
import type { CartLine, CartMutationErrorCode, CartState } from '~/pos/domain/cart'
import { dualTaxDisplayRows, formatTaxRate } from '~/pos/domain/tax-rows'
import type { CartTotalsView } from '~/pos/hooks/use-cart-totals'
import { CartLineRow } from './CartLineRow'
import type { SellSkuUomOption } from './types'

export interface CartPanelProps {
  cart: CartState
  totals: CartTotalsView
  selectedLineId: string | null
  shiftOpen: boolean
  /** Shift not read yet: do not offer to open one. */
  shiftLoading?: boolean
  /** Present when this staff member may open a shift. */
  onOpenShift?: () => void
  configBlocked?: boolean
  uomOptionsBySku: ReadonlyMap<string, readonly SellSkuUomOption[]>
  onSelectLine: (lineId: string) => void
  onIncrementLine: (lineId: string) => void
  onDecrementLine: (lineId: string) => void
  onSetQty: (lineId: string, qtyInput: string) => CartMutationErrorCode | null
  onChangeUom: (lineId: string, option: SellSkuUomOption) => CartMutationErrorCode | null
  onOpenPriceEdit: (line: CartLine) => void
  onOpenLineDiscount: (line: CartLine) => void
  onOpenBillDiscount: () => void
  onOpenCustomer: () => void
  onRemoveLine: (lineId: string) => void
  onPay: () => void
}

export function CartPanel({
  cart,
  totals,
  selectedLineId,
  shiftOpen,
  shiftLoading = false,
  onOpenShift,
  configBlocked = false,
  uomOptionsBySku,
  onSelectLine,
  onIncrementLine,
  onDecrementLine,
  onSetQty,
  onChangeUom,
  onOpenPriceEdit,
  onOpenLineDiscount,
  onOpenBillDiscount,
  onOpenCustomer,
  onRemoveLine,
  onPay,
}: CartPanelProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { calc, cashTotal, roundingDelta, itemCount } = totals
  const canPay = shiftOpen && !configBlocked && cart.lines.length > 0
  const shiftMissing = !shiftOpen && !shiftLoading
  // Without a shift the pay button leads to opening one, for staff who may.
  const openShiftAction = shiftMissing ? onOpenShift : undefined
  const payLabel = !shiftMissing
    ? t('pos.cart.payButton')
    : openShiftAction
      ? t('pos.shift.openShiftCta')
      : t('pos.cart.shiftClosedDisabled')
  const totalDiscount = calc.lineDiscountTotal + calc.billDiscountTotal
  const [sheetOpen, setSheetOpen] = useState(false) // phone
  // shortcut: a button pulls the tablet panel up, not a drag gesture; add the gesture if cashiers ask for it.
  const [tall, setTall] = useState(false) // tablet portrait

  const barSummary = (
    <>
      <ShoppingCart className="size-4 shrink-0 text-ink-soft" aria-hidden="true" />
      <span className="shrink-0 text-label text-ink-soft tabular-nums">
        {t('pos.cart.itemsCount', { count: itemCount })}
      </span>
      <span className="truncate font-mono text-h3 font-bold tabular-nums text-ink">
        {formatMoney(calc.grandTotal, locale)}
      </span>
    </>
  )

  const content = (
    <>
      <div className="flex shrink-0 flex-col gap-2 border-b border-line px-3.5 py-2.5">
        <div className="hidden items-center justify-between gap-2 lg:flex">
          <div className="flex min-w-0 items-center gap-2">
            <ShoppingCart className="size-4 shrink-0 text-ink-soft" aria-hidden="true" />
            <h2 className="truncate text-h3 font-semibold text-ink">{t('pos.cart.title')}</h2>
          </div>
          <span className="shrink-0 whitespace-nowrap rounded-full bg-surface-sunken px-2.5 py-0.5 text-caption font-medium text-ink-soft tabular-nums">
            {t('pos.cart.itemsCount', { count: itemCount })}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onOpenCustomer}
            className="min-w-0 flex-1 justify-start"
          >
            <User className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {cart.customer?.name
                ? cart.customer.name
                : cart.customer?.phone ?? t('pos.cart.customerButton')}
            </span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={cart.lines.length === 0}
            onClick={onOpenBillDiscount}
            className="shrink-0"
          >
            <Percent className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{t('pos.cart.billDiscountButton')}</span>
          </Button>
        </div>
      </div>

      <div role="list" className="flex min-h-40 flex-1 flex-col gap-1.5 overflow-y-auto p-2.5">
        {cart.lines.length === 0 ? (
          <div className="flex flex-1 items-center justify-center rounded-card border border-dashed border-line bg-surface-sunken p-6 text-center text-body text-ink-soft">
            {t('pos.cart.empty')}
          </div>
        ) : (
          cart.lines.map((line, index) => {
            const lineCalc = calc.lines[index]
            return (
              <CartLineRow
                key={line.id}
                line={line}
                lineNet={lineCalc?.lineNet ?? line.unitPrice}
                lineDiscount={toMoney(lineCalc?.lineDiscount ?? 0)}
                selected={line.id === selectedLineId}
                uomOptions={uomOptionsBySku.get(line.skuId ?? '') ?? []}
                onSelect={() => onSelectLine(line.id)}
                onIncrement={() => onIncrementLine(line.id)}
                onDecrement={() => onDecrementLine(line.id)}
                onSetQty={(q) => onSetQty(line.id, q)}
                onChangeUom={(opt) => onChangeUom(line.id, opt)}
                onOpenPriceEdit={() => onOpenPriceEdit(line)}
                onOpenDiscount={() => onOpenLineDiscount(line)}
                onRemove={() => onRemoveLine(line.id)}
              />
            )
          })
        )}
      </div>

      <div className="shrink-0 border-t border-line bg-surface-sunken p-3.5">
        <dl className="flex flex-col gap-1.5 text-label">
          <div className="flex justify-between text-ink-soft">
            <dt>{t('pos.cart.subtotal')}</dt>
            <dd className="font-mono tabular-nums">{formatMoney(calc.grossTotal, locale)}</dd>
          </div>

          {totalDiscount > 0 ? (
            <div className="flex justify-between text-warning-ink">
              <dt>{t('pos.cart.discountTotal')}</dt>
              <dd className="font-mono tabular-nums">-{formatMoney(toMoney(totalDiscount), locale)}</dd>
            </div>
          ) : null}

          {calc.serviceCharge > 0 ? (
            <div className="flex justify-between text-ink-soft">
              <dt>{t('pos.cart.serviceCharge')}</dt>
              <dd className="font-mono tabular-nums">{formatMoney(calc.serviceCharge, locale)}</dd>
            </div>
          ) : null}

          {cart.config.taxProfile === 'PPN_PB1' && cart.config.priceTaxMode !== 'INCLUSIVE'
            ? dualTaxDisplayRows(cart.config, calc).map((r) => (
                <div key={r.code} className="flex justify-between text-ink-soft">
                  <dt>{t('pos.cart.taxLabel', { profile: `${r.code} ${formatTaxRate(r.rate)}%` })}</dt>
                  <dd className="font-mono tabular-nums">{formatMoney(toMoney(r.amount), locale)}</dd>
                </div>
              ))
            : null}

          {cart.config.taxProfile !== 'NONE' &&
          cart.config.taxProfile !== 'PPN_PB1' &&
          cart.config.priceTaxMode !== 'INCLUSIVE' &&
          calc.taxAmount > 0 ? (
            <div className="flex justify-between text-ink-soft">
              <dt>{t('pos.cart.taxLabel', { profile: cart.config.taxProfile })}</dt>
              <dd className="font-mono tabular-nums">{formatMoney(calc.taxAmount, locale)}</dd>
            </div>
          ) : null}

          {roundingDelta !== 0 ? (
            <div className="flex justify-between text-ink-soft">
              <dt>{t('pos.cart.roundingLabel')}</dt>
              <dd className="font-mono tabular-nums">
                {roundingDelta > 0
                  ? `+${formatMoney(toMoney(roundingDelta), locale)}`
                  : `-${formatMoney(toMoney(Math.abs(roundingDelta)), locale)}`}
              </dd>
            </div>
          ) : null}

          <div className="mt-1 flex items-baseline justify-between border-t border-line pt-2 text-h3 font-bold text-ink">
            <dt>{t('pos.cart.grandTotal')}</dt>
            <dd className="font-mono tabular-nums">{formatMoney(calc.grandTotal, locale)}</dd>
          </div>

          {roundingDelta !== 0 ? (
            <div className="flex justify-between text-caption text-ink-soft">
              <dt>{t('pos.cart.cashTotalLabel')}</dt>
              <dd className="font-mono font-semibold tabular-nums">
                {formatMoney(cashTotal, locale)}
              </dd>
            </div>
          ) : null}
        </dl>

        <Button
          type="button"
          variant="primary"
          size="xl"
          fullWidth
          disabled={!canPay && !openShiftAction}
          onClick={openShiftAction ?? onPay}
          className="mt-3 justify-between border border-transparent disabled:border-line wide:max-lg:hidden"
        >
          <span>{payLabel}</span>
          {shiftOpen ? (
            <span className="rounded bg-surface/20 px-2 py-0.5 font-mono text-caption">
              {t('pos.cart.payShortcutHint')}
            </span>
          ) : null}
        </Button>
        {shiftMissing && !onOpenShift ? (
          <p className="mt-1 text-caption text-ink-soft">{t('pos.shift.openNotAllowed')}</p>
        ) : null}
      </div>
    </>
  )

  return (
    <aside
      aria-label={t('pos.cart.title')}
      className={cn(
        'sticky bottom-0 flex min-h-0 w-full min-w-0 shrink-0 flex-col border-t border-line bg-surface wide:static',
        tall ? 'wide:max-lg:h-17/20' : 'wide:max-lg:h-2/5',
        'wide:max-lg:overflow-y-auto lg:h-full lg:w-cart lg:overflow-visible lg:border-t-0 lg:border-l xl:w-cart-wide',
      )}
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3.5 py-2 lg:hidden">
        <button
          type="button"
          className="flex min-h-control-md min-w-0 flex-1 flex-wrap items-center gap-x-2 rounded-control text-left wide:hidden"
          onClick={() => setSheetOpen(true)}
        >
          {barSummary}
          <span className="text-caption font-medium text-action">{t('pos.cart.viewCart')}</span>
        </button>
        <div className="hidden min-w-0 flex-1 items-center gap-2 wide:flex">
          {barSummary}
          <Button type="button" variant="ghost" size="sm" aria-expanded={tall} onClick={() => setTall(!tall)}>
            {tall ? (
              <ChevronDown className="size-4" aria-hidden="true" />
            ) : (
              <ChevronUp className="size-4" aria-hidden="true" />
            )}
            {t(tall ? 'pos.cart.collapse' : 'pos.cart.expand')}
          </Button>
        </div>
        <Button
          type="button"
          variant="primary"
          size="lg"
          disabled={!canPay && !openShiftAction}
          onClick={openShiftAction ?? onPay}
          className="shrink-0"
        >
          {payLabel}
        </Button>
      </div>

      <div className="hidden min-h-0 flex-1 flex-col wide:flex">{content}</div>

      <Dialog
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        title={t('pos.cart.title')}
        variant="sheet"
        contentClassName="h-17/20 p-3"
      >
        <div className="flex h-full flex-col">{content}</div>
      </Dialog>
    </aside>
  )
}
