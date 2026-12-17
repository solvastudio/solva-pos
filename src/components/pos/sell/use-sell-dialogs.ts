import { useState } from 'react'
import type { DiscountTarget } from '~/components/pos/sell/DiscountDialog'
import type { VariantPickerOption } from '~/components/pos/sell/VariantPickerDialog'
import type { ProductRecord } from '~/pos/db/types'
import type { CartLine, ResolvedCartItem } from '~/pos/domain/cart'

export type OpenPriceTarget =
  | { mode: 'ADD'; item: ResolvedCartItem; suggested: number | null }
  | { mode: 'EDIT'; line: CartLine }

/** Which dialog of the sell screen is open. */
export function useSellDialogs() {
  const [variantModal, setVariantModal] = useState<{
    product: ProductRecord
    options: VariantPickerOption[]
  } | null>(null)
  const [openPriceModal, setOpenPriceModal] = useState<OpenPriceTarget | null>(null)
  const [discountModal, setDiscountModal] = useState<DiscountTarget | null>(null)
  const [customerModalOpen, setCustomerModalOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)

  /** Closes the topmost dialog; returns false when none was open. */
  function closeTop(): boolean {
    if (openPriceModal) setOpenPriceModal(null)
    else if (discountModal) setDiscountModal(null)
    else if (customerModalOpen) setCustomerModalOpen(false)
    else if (variantModal) setVariantModal(null)
    else if (shortcutsOpen) setShortcutsOpen(false)
    else return false
    return true
  }

  return {
    variantModal,
    setVariantModal,
    openPriceModal,
    setOpenPriceModal,
    discountModal,
    setDiscountModal,
    customerModalOpen,
    setCustomerModalOpen,
    shortcutsOpen,
    setShortcutsOpen,
    closeTop,
  }
}

export type SellDialogState = ReturnType<typeof useSellDialogs>
