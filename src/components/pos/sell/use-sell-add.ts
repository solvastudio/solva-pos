import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { addItemErrorKey } from '~/components/pos/sell/scan-item'
import { useItemPick } from '~/components/pos/sell/use-item-pick'
import type { SellDialogState } from '~/components/pos/sell/use-sell-dialogs'
import type { ResolvedCartItem } from '~/pos/domain/cart'
import { posCartStore } from '~/pos/state/cart-store'

const cartTaxProfile = () => posCartStore.getState().cart.config.taxProfile

/** Picking an item on the sell screen: it goes into the cart. */
export function useSellAdd(
  input: Omit<Parameters<typeof useItemPick>[0], 'openVariantPicker' | 'taxProfile' | 'onResolved'> & {
    dialogs: Pick<SellDialogState, 'setVariantModal' | 'setOpenPriceModal'>
  },
) {
  const { dialogs, setFeedbackError } = input
  const { setVariantModal, setOpenPriceModal } = dialogs
  const { t } = useTranslation()

  const addToCart = useCallback(
    (resolved: ResolvedCartItem) => {
      if (resolved.price.kind === 'OPEN_PRICE') {
        setOpenPriceModal({ mode: 'ADD', item: resolved, suggested: resolved.price.suggested })
        return
      }
      const res = posCartStore.getState().addItem(resolved)
      if (!res.ok) {
        setFeedbackError(String(t(addItemErrorKey(res.error) as never, { name: resolved.itemName } as never)))
      }
    },
    [setFeedbackError, setOpenPriceModal, t],
  )

  return useItemPick({
    ...input,
    openVariantPicker: setVariantModal,
    taxProfile: cartTaxProfile,
    onResolved: addToCart,
  })
}
