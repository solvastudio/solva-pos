import { useState } from 'react'
import type { BillPanelItemView } from '~/components/pos/fnb/BillItemRow'
import type { SellCatalogItem } from '~/components/pos/sell/types'
import type { BillItemModifierInput } from '~/lib/contracts'
import type { PriceResolution } from '~/modules/catalog/shared'
import type { ProductRecord } from '~/pos/db/types'
import type { ResolvedCartItem } from '~/pos/domain/cart'
import type { ProductModifierGroupWithOptions } from '~/pos/data/table.repo'

/** Open/closed and payload state of every dialog launched from the bill detail screen. */
export function useBillDetailModals() {
  // Modal states
  const [variantModal, setVariantModal] = useState<{
    product: ProductRecord
    options: Array<{ sku: SellCatalogItem['defaultSku']; price: PriceResolution }>
  } | null>(null)
  const [openPriceItem, setOpenPriceItem] = useState<ResolvedCartItem | null>(null)
  const [modModal, setModModal] = useState<
    | {
        mode: 'ADD'
        resolved: ResolvedCartItem
        openPriceOverride?: number
        groups: ProductModifierGroupWithOptions[]
      }
    | {
        mode: 'EDIT'
        billItemId: string
        itemName: string
        baseUnitPrice: number
        groups: ProductModifierGroupWithOptions[]
        initialSelected: BillItemModifierInput[]
      }
    | null
  >(null)
  const [voidModalItem, setVoidModalItem] = useState<BillPanelItemView | null>(null)
  const [customerOpen, setCustomerOpen] = useState(false)
  const [tableModalOpen, setTableModalOpen] = useState(false)
  const [discountModalTarget, setDiscountModalTarget] = useState<
    { kind: 'BILL' } | { kind: 'ITEM'; item: BillPanelItemView } | null
  >(null)
  const [handoverOpen, setHandoverOpen] = useState(false)
  const [handoverError, setHandoverError] = useState<string | null>(null)

  return {
    variantModal,
    setVariantModal,
    openPriceItem,
    setOpenPriceItem,
    modModal,
    setModModal,
    voidModalItem,
    setVoidModalItem,
    customerOpen,
    setCustomerOpen,
    tableModalOpen,
    setTableModalOpen,
    discountModalTarget,
    setDiscountModalTarget,
    handoverOpen,
    setHandoverOpen,
    handoverError,
    setHandoverError,
  }
}
