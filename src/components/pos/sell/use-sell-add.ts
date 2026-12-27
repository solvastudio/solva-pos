import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { buildCartItemForSku } from '~/components/pos/sell/cart-item'
import { resolveCatalogPrice, skuUomKey } from '~/components/pos/sell/catalog-pricing'
import { addItemErrorKey, scanToCartItem } from '~/components/pos/sell/scan-item'
import type { SellCatalogItem } from '~/components/pos/sell/types'
import type { SellCatalog } from '~/components/pos/sell/use-sell-catalog'
import type { SellDialogState } from '~/components/pos/sell/use-sell-dialogs'
import type { PriceResolution } from '~/modules/catalog/shared'
import { createCatalogScanDeps, findByBarcode } from '~/pos/data/catalog.repo'
import { recordUnknownBarcode } from '~/pos/data/unknown-barcode.repo'
import type { SolvaDb } from '~/pos/db/solva-db'
import type { ProductRecord, SkuRecord } from '~/pos/db/types'
import type { ResolvedCartItem } from '~/pos/domain/cart'
import { resolveItemTax } from '~/pos/domain/item-tax'
import { posCartStore } from '~/pos/state/cart-store'
import { resolveScan } from '~/pos/usecases/catalog/resolve-scan'

/** Every way an item gets into the cart: product card, variant picker, barcode and search. */
export function useSellAdd(input: {
  db: SolvaDb | null
  outletId: string | null
  catalog: SellCatalog
  searchQuery: string
  setSearchQuery: (value: string) => void
  filteredItems: readonly SellCatalogItem[]
  setFeedbackError: (message: string | null) => void
  blockedMessage?: string | null
  dialogs: Pick<SellDialogState, 'setVariantModal' | 'setOpenPriceModal'>
}) {
  const { db, outletId, catalog, searchQuery, setSearchQuery, filteredItems, setFeedbackError, blockedMessage = null } = input
  const { setVariantModal, setOpenPriceModal } = input.dialogs
  const { uomOptionsBySku, catalogItems, categoryTax, priceMap } = catalog
  const { t } = useTranslation()

  const handleResolvedAdd = useCallback(
    (resolved: ResolvedCartItem) => {
      setFeedbackError(null)
      if (blockedMessage) {
        setFeedbackError(blockedMessage)
        return
      }
      const taxCheck = resolveItemTax(posCartStore.getState().cart.config.taxProfile, resolved)
      if (!taxCheck.ok) {
        setFeedbackError(t('pos.sell.taxUnresolved', { name: resolved.itemName }))
        return
      }
      if (resolved.price.kind === 'OPEN_PRICE') {
        setOpenPriceModal({ mode: 'ADD', item: resolved, suggested: resolved.price.suggested })
        return
      }
      const res = posCartStore.getState().addItem(resolved)
      if (!res.ok) {
        setFeedbackError(String(t(addItemErrorKey(res.error) as never, { name: resolved.itemName } as never)))
      }
    },
    [blockedMessage, setFeedbackError, setOpenPriceModal, t],
  )

  const noteUnknownBarcode = useCallback(
    (barcode: string) => {
      if (!db || !outletId) return
      void recordUnknownBarcode(db, { barcode, outletId, nowIso: new Date().toISOString() }).catch(
        () => undefined,
      )
    },
    [db, outletId],
  )

  const handleBarcodeScan = useCallback(
    async (barcode: string) => {
      if (!db || !outletId) return
      window.dispatchEvent(new CustomEvent('solva:scan'))
      const scan = await resolveScan(barcode, outletId, createCatalogScanDeps(db))
      if (scan.kind === 'UNKNOWN_BARCODE') noteUnknownBarcode(barcode)

      const outcome = scanToCartItem(scan, barcode, { uomOptionsBySku, catalogItems, categoryTax })
      if (!outcome.ok) {
        setFeedbackError(String(t(outcome.messageKey as never, { name: outcome.name } as never)))
        return
      }
      handleResolvedAdd(outcome.item)
    },
    [catalogItems, categoryTax, db, handleResolvedAdd, noteUnknownBarcode, outletId, setFeedbackError, t, uomOptionsBySku],
  )

  const addItemForSku = useCallback(
    (product: ProductRecord, sku: SkuRecord, price: PriceResolution) => {
      const resolved = buildCartItemForSku(product, sku, price, uomOptionsBySku.get(sku.id) ?? [], categoryTax)
      if (!resolved) {
        setFeedbackError(t('pos.sell.uomMissing', { name: product.name }))
        return
      }
      handleResolvedAdd(resolved)
    },
    [categoryTax, handleResolvedAdd, setFeedbackError, t, uomOptionsBySku],
  )

  const handleSelectProduct = useCallback(
    (item: SellCatalogItem) => {
      if (blockedMessage) {
        setFeedbackError(blockedMessage)
        return
      }
      if (item.skus.length > 1) {
        const options = item.skus.map((sku) => ({
          sku,
          price: resolveCatalogPrice(
            item.product,
            priceMap.get(skuUomKey(sku.id, item.product.base_uom_id)),
          ),
        }))
        setVariantModal({ product: item.product, options })
        return
      }
      addItemForSku(item.product, item.defaultSku, item.price)
    },
    [addItemForSku, blockedMessage, priceMap, setFeedbackError, setVariantModal],
  )

  const handleSearchSubmit = useCallback(async () => {
    const text = searchQuery.trim()
    if (!db || text.length === 0) return
    // Typed barcode + Enter behaves like a scan (FR-POS-017).
    if (await findByBarcode(db, text)) {
      setSearchQuery('')
      await handleBarcodeScan(text)
      return
    }
    if (filteredItems.length === 1) {
      handleSelectProduct(filteredItems[0]!)
      return
    }
    if (/^\d{8,14}$/.test(text)) {
      noteUnknownBarcode(text)
      setFeedbackError(t('pos.scan.unknownBarcode'))
    }
  }, [db, filteredItems, handleBarcodeScan, handleSelectProduct, noteUnknownBarcode, searchQuery, setFeedbackError, setSearchQuery, t])

  return { handleBarcodeScan, addItemForSku, handleSelectProduct, handleSearchSubmit }
}
