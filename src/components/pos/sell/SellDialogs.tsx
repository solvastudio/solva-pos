import { lazy, Suspense } from 'react'
import type { SellDialogState } from '~/components/pos/sell/use-sell-dialogs'
import type { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { toMoney } from '~/lib/kernel'
import type { PriceResolution } from '~/modules/catalog/shared'
import type { ProductRecord, SkuRecord } from '~/pos/db/types'
import type { CartDiscount, CartState } from '~/pos/domain/cart'
import { posCartStore } from '~/pos/state/cart-store'
import { enqueueAudit } from '~/pos/usecases/audit/enqueue-audit'

const LazyOpenPriceDialog = lazy(() =>
  import('~/components/pos/sell/OpenPriceDialog').then((m) => ({
    default: m.OpenPriceDialog,
  })),
)
const LazyDiscountDialog = lazy(() =>
  import('~/components/pos/sell/DiscountDialog').then((m) => ({
    default: m.DiscountDialog,
  })),
)
const LazyCustomerDialog = lazy(() =>
  import('~/components/pos/sell/CustomerDialog').then((m) => ({
    default: m.CustomerDialog,
  })),
)
const LazyVariantPickerDialog = lazy(() =>
  import('~/components/pos/sell/VariantPickerDialog').then((m) => ({
    default: m.VariantPickerDialog,
  })),
)
const LazyShortcutsDialog = lazy(() =>
  import('~/components/pos/sell/ShortcutsDialog').then((m) => ({
    default: m.ShortcutsDialog,
  })),
)

export interface SellDialogsProps {
  readonly dialogs: SellDialogState
  readonly cart: CartState
  readonly roleLimitPct: string
  readonly shell: ReturnType<typeof usePosShellActions>
  readonly onSelectSku: (product: ProductRecord, sku: SkuRecord, price: PriceResolution) => void
}

export function SellDialogs({ dialogs, cart, roleLimitPct, shell, onSelectSku }: SellDialogsProps) {
  const { db, device, sessionStaff } = shell
  const { variantModal, openPriceModal, discountModal } = dialogs

  async function handleApplyDiscount(
    discount: CartDiscount | null,
    approval?: { approverId: string; reason: string },
  ) {
    if (!discountModal) return
    const nextDiscount: CartDiscount | null =
      discount && approval
        ? { ...discount, approvedBy: approval.approverId, reason: approval.reason }
        : discount

    if (discountModal.kind === 'LINE') {
      posCartStore.getState().setLineDiscount(discountModal.line.id, nextDiscount)
    } else {
      posCartStore.getState().setBillDiscount(nextDiscount)
    }

    if (approval && db && device && sessionStaff) {
      await enqueueAudit(db, {
        action: 'discount.approve',
        entityType: 'sale_draft',
        entityId: cart.finalizeId,
        registerId: device.register_id,
        actorUserId: sessionStaff.staffId,
        approverUserId: approval.approverId,
        reasonCode: 'SUPERVISOR_OVERRIDE',
        reasonText: approval.reason,
        occurredAtIso: new Date(shell.clockBounds.trustedNowMs).toISOString(),
      })
    }
  }

  return (
    <>
      {variantModal ? (
        <Suspense fallback={null}>
          <LazyVariantPickerDialog
            open={Boolean(variantModal)}
            product={variantModal.product}
            options={variantModal.options}
            onOpenChange={(open) => {
              if (!open) dialogs.setVariantModal(null)
            }}
            onSelectSku={(opt) => {
              onSelectSku(variantModal.product, opt.sku, opt.price)
            }}
          />
        </Suspense>
      ) : null}

      {openPriceModal ? (
        <Suspense fallback={null}>
          <LazyOpenPriceDialog
            open={Boolean(openPriceModal)}
            productName={
              openPriceModal.mode === 'ADD'
                ? openPriceModal.item.itemName
                : openPriceModal.line.itemName
            }
            initialPrice={
              openPriceModal.mode === 'ADD'
                ? openPriceModal.suggested
                : openPriceModal.line.unitPrice
            }
            onOpenChange={(open) => {
              if (!open) dialogs.setOpenPriceModal(null)
            }}
            onConfirm={(price) => {
              if (openPriceModal.mode === 'ADD') {
                posCartStore.getState().addItem(openPriceModal.item, {
                  openPriceOverride: price,
                })
              } else {
                posCartStore.getState().setOpenPrice(openPriceModal.line.id, toMoney(price))
              }
            }}
          />
        </Suspense>
      ) : null}

      {discountModal ? (
        <Suspense fallback={null}>
          <LazyDiscountDialog
            open={Boolean(discountModal)}
            target={discountModal}
            cart={cart}
            roleLimitPct={roleLimitPct}
            db={db}
            outletId={device?.outlet_id ?? ''}
            deviceId={device?.device_id ?? ''}
            registerId={device?.register_id ?? ''}
            requesterId={sessionStaff?.staffId ?? ''}
            trustedNowMs={shell.clockBounds.trustedNowMs}
            maxSeenMs={shell.clockBounds.maxSeenMs}
            onOpenChange={(open) => {
              if (!open) dialogs.setDiscountModal(null)
            }}
            onApply={(disc, approval) => {
              void handleApplyDiscount(disc, approval)
            }}
          />
        </Suspense>
      ) : null}

      {dialogs.customerModalOpen ? (
        <Suspense fallback={null}>
          <LazyCustomerDialog
            open={dialogs.customerModalOpen}
            initialCustomer={cart.customer}
            onOpenChange={dialogs.setCustomerModalOpen}
            onSave={(cust) => {
              posCartStore.getState().setCustomer(cust)
            }}
          />
        </Suspense>
      ) : null}

      {dialogs.shortcutsOpen ? (
        <Suspense fallback={null}>
          <LazyShortcutsDialog open={dialogs.shortcutsOpen} onOpenChange={dialogs.setShortcutsOpen} />
        </Suspense>
      ) : null}
    </>
  )
}
