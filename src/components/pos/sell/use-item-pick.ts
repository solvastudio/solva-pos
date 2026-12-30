import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { buildCartItemForSku, variantOptions } from '~/components/pos/sell/cart-item'
import { scanToCartItem } from '~/components/pos/sell/scan-item'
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
import { resolveScan } from '~/pos/usecases/catalog/resolve-scan'

/**
 * Every way an item gets picked (product card, variant picker, barcode and search), for the cart
 * and for a bill alike. Where the picked item goes is `onResolved`.
 */
export function useItemPick(input: {
  db: SolvaDb | null
  outletId: string | null
  catalog: Pick<SellCatalog, 'uomOptionsBySku' | 'catalogItems' | 'categoryTax' | 'priceMap'>
  searchQuery: string
  setSearchQuery: (value: string) => void
  filteredItems: readonly SellCatalogItem[]
  setFeedbackError: (message: string | null) => void
  blockedMessage?: string | null
  openVariantPicker: NonNullable<SellDialogState['setVariantModal']>
  /** Read when an item is picked, so a config change needs no new callbacks. */
  taxProfile: () => Parameters<typeof resolveItemTax>[0]
  onResolved: (resolved: ResolvedCartItem) => void
}) {
  const { db, outletId, searchQuery, setSearchQuery, filteredItems, setFeedbackError, blockedMessage = null } = input
  const { openVariantPicker, taxProfile, onResolved } = input
  const { uomOptionsBySku, catalogItems, categoryTax, priceMap } = input.catalog
  const { t } = useTranslation()

  const pickResolved = useCallback(
    (resolved: ResolvedCartItem) => {
      setFeedbackError(null)
      if (blockedMessage) {
        setFeedbackError(blockedMessage)
        return
      }
      if (!resolveItemTax(taxProfile(), resolved).ok) {
        setFeedbackError(t('pos.sell.taxUnresolved', { name: resolved.itemName }))
        return
      }
      onResolved(resolved)
    },
    [blockedMessage, onResolved, setFeedbackError, t, taxProfile],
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
      pickResolved(outcome.item)
    },
    [catalogItems, categoryTax, db, noteUnknownBarcode, outletId, pickResolved, setFeedbackError, t, uomOptionsBySku],
  )

  const addItemForSku = useCallback(
    (product: ProductRecord, sku: SkuRecord, price: PriceResolution) => {
      const resolved = buildCartItemForSku(product, sku, price, uomOptionsBySku.get(sku.id) ?? [], categoryTax)
      if (!resolved) {
        setFeedbackError(t('pos.sell.uomMissing', { name: product.name }))
        return
      }
      pickResolved(resolved)
    },
    [categoryTax, pickResolved, setFeedbackError, t, uomOptionsBySku],
  )

  const handleSelectProduct = useCallback(
    (item: SellCatalogItem) => {
      if (blockedMessage) {
        setFeedbackError(blockedMessage)
        return
      }
      if (item.skus.length > 1) {
        openVariantPicker({ product: item.product, options: variantOptions(item.product, item.skus, priceMap) })
        return
      }
      addItemForSku(item.product, item.defaultSku, item.price)
    },
    [addItemForSku, blockedMessage, openVariantPicker, priceMap, setFeedbackError],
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
