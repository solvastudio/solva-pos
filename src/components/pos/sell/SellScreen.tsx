import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CartPanel } from '~/components/pos/sell/CartPanel'
import { buildCartItemForSku } from '~/components/pos/sell/cart-item'
import { resolveCatalogPrice, skuUomKey } from '~/components/pos/sell/catalog-pricing'
import { buildCatalogSearchIndex, matchesCatalogQuery } from '~/components/pos/sell/catalog-search-index'
import { CategoryTabs } from '~/components/pos/sell/CategoryTabs'
import type { DiscountTarget } from '~/components/pos/sell/DiscountDialog'
import { NoShiftBanner } from '~/components/pos/sell/NoShiftBanner'
import { ProductGrid } from '~/components/pos/sell/ProductGrid'
import { SearchBar } from '~/components/pos/sell/SearchBar'
import type { SellCatalogItem } from '~/components/pos/sell/types'
import { useSellCatalog } from '~/components/pos/sell/use-sell-catalog'
import { useSellSession } from '~/components/pos/sell/use-sell-session'
import { useWedgeScanner } from '~/components/pos/sell/use-wedge-scanner'
import type { VariantPickerOption } from '~/components/pos/sell/VariantPickerDialog'
import { PosWorkspaceShell } from '~/components/pos/shell/PosWorkspaceShell'
import { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { CircleAlert, TriangleAlert } from '~/components/ui/icons'
import { toMoney } from '~/lib/kernel'
import { BARCODE_MAX_LENGTH, resolveEffectiveTax, type PriceResolution } from '~/modules/catalog/shared'
import type { BootResult } from '~/pos/boot/boot'
import { createCatalogScanDeps, findByBarcode } from '~/pos/data/catalog.repo'
import { recordUnknownBarcode } from '~/pos/data/unknown-barcode.repo'
import type { ProductRecord, SkuRecord } from '~/pos/db/types'
import type { CartDiscount, CartLine, ResolvedCartItem } from '~/pos/domain/cart'
import { resolveItemTax } from '~/pos/domain/item-tax'
import { useCart, useCartLines, useSelectedCartLineId } from '~/pos/hooks/use-cart'
import { useCartTotals } from '~/pos/hooks/use-cart-totals'
import { useSellShortcuts } from '~/pos/hooks/use-shortcuts'
import { posCartStore } from '~/pos/state/cart-store'
import { enqueueAudit } from '~/pos/usecases/audit/enqueue-audit'
import { resolveScan } from '~/pos/usecases/catalog/resolve-scan'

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

export interface SellScreenProps {
  tenant: string
  bootResult: BootResult
}

export function SellScreen({ tenant, bootResult }: SellScreenProps) {
  const { t } = useTranslation()
  const shell = usePosShellActions(tenant, bootResult)
  const { db, device, tenantName, cleanSlug, sessionStaff, openShift, navigate } = shell

  const searchInputRef = useRef<HTMLInputElement | null>(null)

  const cart = useCart((s) => s.cart)
  const lines = useCartLines()
  const selectedLineId = useSelectedCartLineId()
  const totals = useCartTotals()

  const { catalog, loadFailed: catalogLoadFailed } = useSellCatalog(db, device?.outlet_id ?? null)
  const { categories, catalogItems, uomOptionsBySku, barcodesBySkuId, priceMap, categoryTax } = catalog

  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [feedbackError, setFeedbackError] = useState<string | null>(null)

  const [variantModal, setVariantModal] = useState<{
    product: ProductRecord
    options: VariantPickerOption[]
  } | null>(null)
  const [openPriceModal, setOpenPriceModal] = useState<
    | { mode: 'ADD'; item: ResolvedCartItem; suggested: number | null }
    | { mode: 'EDIT'; line: CartLine }
    | null
  >(null)
  const [discountModal, setDiscountModal] = useState<DiscountTarget | null>(null)
  const [customerModalOpen, setCustomerModalOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)

  // A one-off message, not derived state: search, scan, and add actions clear feedbackError.
  useEffect(() => {
    if (catalogLoadFailed) setFeedbackError(t('pos.sell.catalogLoadFailed'))
  }, [catalogLoadFailed, t])

  const { roleLimitPct, configBlocked } = useSellSession({
    db,
    device,
    sessionStaff,
    openShiftId: openShift?.id ?? null,
    onLoadFailed: () => setFeedbackError(t('pos.sell.catalogLoadFailed')),
  })

  const searchIndex = useMemo(
    () => buildCatalogSearchIndex(catalogItems, barcodesBySkuId),
    [catalogItems, barcodesBySkuId],
  )
  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return searchIndex
      .filter((entry) => {
        if (selectedCategoryId && entry.item.product.category_id !== selectedCategoryId) {
          return false
        }
        return matchesCatalogQuery(entry, q)
      })
      .map((entry) => entry.item)
  }, [searchIndex, searchQuery, selectedCategoryId])

  const handleResolvedAdd = useCallback(
    (resolved: ResolvedCartItem) => {
      setFeedbackError(null)
      const taxCheck = resolveItemTax(posCartStore.getState().cart.config.taxProfile, resolved)
      if (!taxCheck.ok) {
        setFeedbackError(t('pos.sell.taxUnresolved', { name: resolved.itemName }))
        return
      }
      if (resolved.price.kind === 'OPEN_PRICE') {
        setOpenPriceModal({
          mode: 'ADD',
          item: resolved,
          suggested: resolved.price.suggested,
        })
        return
      }
      const res = posCartStore.getState().addItem(resolved)
      if (!res.ok) {
        setFeedbackError(
          res.error === 'NO_PRICE'
            ? t('pos.scan.noPrice', { name: resolved.itemName })
            : res.error === 'TAX_UNRESOLVED'
              ? t('pos.sell.taxUnresolved', { name: resolved.itemName })
              : t('pos.cart.qtyErrorInvalid'),
        )
      }
    },
    [t],
  )

  const handleBarcodeScan = useCallback(
    async (barcode: string) => {
      if (!db || !device) return
      window.dispatchEvent(new CustomEvent('solva:scan'))
      const scanRes = await resolveScan(barcode, device.outlet_id, createCatalogScanDeps(db))

      if (scanRes.kind === 'UNKNOWN_BARCODE') {
        void recordUnknownBarcode(db, {
          barcode,
          outletId: device.outlet_id,
          nowIso: new Date().toISOString(),
        }).catch(() => undefined)
        setFeedbackError(t('pos.scan.unknownBarcode'))
        return
      }
      if (scanRes.kind === 'UNAVAILABLE_AT_OUTLET') {
        setFeedbackError(t('pos.scan.unavailable', { name: scanRes.productName }))
        return
      }
      if (scanRes.kind === 'NOT_SELLABLE') {
        setFeedbackError(t('pos.scan.notSellable', { name: scanRes.productName }))
        return
      }
      if (scanRes.kind === 'INACTIVE') {
        setFeedbackError(t('pos.scan.inactive', { name: scanRes.productName }))
        return
      }
      if (scanRes.kind === 'NO_PRICE') {
        setFeedbackError(t('pos.scan.noPrice', { name: scanRes.productName }))
        return
      }

      const uomOpts = uomOptionsBySku.get(scanRes.skuId)
      const matchedOpt = uomOpts?.find((o) => o.uom.id === scanRes.uomId)
      // Never invent a unit code or factor: the cart line is copied into the sale snapshot.
      if (!matchedOpt) {
        setFeedbackError(t('pos.sell.uomMissing', { name: scanRes.name }))
        return
      }
      const matchedItem = catalogItems.find((i) => i.product.id === scanRes.productId)
      handleResolvedAdd({
        skuId: scanRes.skuId,
        productId: scanRes.productId,
        uomId: scanRes.uomId,
        skuCode: scanRes.skuCode,
        ...(barcode.length <= BARCODE_MAX_LENGTH ? { scannedBarcode: barcode } : {}),
        itemName: scanRes.name,
        variantLabel: scanRes.variantLabel ?? undefined,
        uomCode: matchedOpt.uom.code,
        conversionFactor: scanRes.conversionFactor,
        taxable: matchedItem?.product.taxable ?? true,
        effectiveTax: matchedItem
          ? resolveEffectiveTax(
              {
                taxable: matchedItem.product.taxable,
                taxCode: matchedItem.product.tax_code ?? null,
                categoryId: matchedItem.product.category_id,
              },
              categoryTax,
            )
          : 'UNRESOLVED',
        productType: scanRes.productType,
        trackStock: scanRes.trackStock,
        allowFraction: matchedOpt.uom.allow_fraction,
        price: scanRes.price,
      })
    },
    [catalogItems, categoryTax, db, device, handleResolvedAdd, t, uomOptionsBySku],
  )

  useWedgeScanner(handleBarcodeScan, () => setSearchQuery(''))

  const buildItemForSku = useCallback(
    (product: ProductRecord, sku: SkuRecord, price: PriceResolution): ResolvedCartItem | null =>
      buildCartItemForSku(product, sku, price, uomOptionsBySku.get(sku.id) ?? [], categoryTax),
    [categoryTax, uomOptionsBySku],
  )

  const addItemForSku = useCallback(
    (product: ProductRecord, sku: SkuRecord, price: PriceResolution) => {
      const resolved = buildItemForSku(product, sku, price)
      if (!resolved) {
        setFeedbackError(t('pos.sell.uomMissing', { name: product.name }))
        return
      }
      handleResolvedAdd(resolved)
    },
    [buildItemForSku, handleResolvedAdd, t],
  )

  const handleSelectProduct = useCallback(
    (item: SellCatalogItem) => {
      if (item.skus.length > 1) {
        const options: VariantPickerOption[] = item.skus.map((sku) => ({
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
    [addItemForSku, priceMap],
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
      if (device) {
        void recordUnknownBarcode(db, {
          barcode: text,
          outletId: device.outlet_id,
          nowIso: new Date().toISOString(),
        }).catch(() => undefined)
      }
      setFeedbackError(t('pos.scan.unknownBarcode'))
    }
  }, [db, device, filteredItems, handleBarcodeScan, handleSelectProduct, searchQuery, t])

  const handlePay = useCallback(() => {
    if (!openShift || configBlocked || lines.length === 0) return
    void posCartStore.getState().flushDraft().then(() => {
      void navigate({ to: '/$tenant/pos/pay' })
    })
  }, [configBlocked, lines.length, navigate, openShift])

  useSellShortcuts({
    onFocusSearch: () => searchInputRef.current?.focus(),
    onPay: handlePay,
    onSelectPrevLine: () => {
      if (lines.length === 0) return
      const curIdx = lines.findIndex((l) => l.id === selectedLineId)
      const prevIdx = curIdx <= 0 ? lines.length - 1 : curIdx - 1
      posCartStore.getState().selectLine(lines[prevIdx]!.id)
    },
    onSelectNextLine: () => {
      if (lines.length === 0) return
      const curIdx = lines.findIndex((l) => l.id === selectedLineId)
      const nextIdx = curIdx < 0 || curIdx >= lines.length - 1 ? 0 : curIdx + 1
      posCartStore.getState().selectLine(lines[nextIdx]!.id)
    },
    onIncrementSelected: () => {
      if (selectedLineId) posCartStore.getState().incrementLine(selectedLineId)
    },
    onDecrementSelected: () => {
      if (selectedLineId) posCartStore.getState().decrementLine(selectedLineId)
    },
    onRemoveSelected: () => {
      if (selectedLineId) posCartStore.getState().removeLine(selectedLineId)
    },
    onEscape: () => {
      if (openPriceModal) setOpenPriceModal(null)
      else if (discountModal) setDiscountModal(null)
      else if (customerModalOpen) setCustomerModalOpen(false)
      else if (variantModal) setVariantModal(null)
      else if (shortcutsOpen) setShortcutsOpen(false)
      else setSearchQuery('')
    },
    onOpenShortcuts: () => setShortcutsOpen(true),
  })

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
    <PosWorkspaceShell
      tenantName={tenantName}
      tenantSlug={cleanSlug}
      outletLabel={shell.outletLabel}
      staffName={shell.staffName || undefined}
      shiftOpen={Boolean(openShift)}
      activeNav="sell"
      onLocaleChange={shell.handleLocaleChange}
      onLockScreen={() => void shell.handleLockScreen()}
      onSwitchStaff={shell.handleSwitchStaff}
      onOpenShortcuts={() => setShortcutsOpen(true)}
    >
      <div className="flex min-h-0 flex-1 flex-col md:flex-row md:overflow-hidden">
        <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3 sm:p-4">
          {!openShift ? <NoShiftBanner /> : null}

          {configBlocked ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-card border border-danger-line bg-danger-soft px-4 py-3 text-danger-ink"
            >
              <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
              <div className="flex flex-col gap-0.5">
                <span className="text-label font-semibold">{t('pos.sell.taxMissingTitle')}</span>
                <span className="text-caption">{t('pos.sell.taxMissingBody')}</span>
              </div>
            </div>
          ) : null}

          {feedbackError ? (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-card border border-danger-line bg-danger-soft px-3 py-2 text-body text-danger-ink"
            >
              <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
              <span>{feedbackError}</span>
            </div>
          ) : null}

          <SearchBar
            ref={searchInputRef}
            value={searchQuery}
            onChange={(val) => {
              setFeedbackError(null)
              setSearchQuery(val)
            }}
            onSubmitSearch={() => {
              void handleSearchSubmit()
            }}
            onCameraScanned={(code) => {
              void handleBarcodeScan(code)
            }}
          />

          <CategoryTabs
            categories={categories}
            selectedCategoryId={selectedCategoryId}
            onSelect={setSelectedCategoryId}
          />

          <ProductGrid
            items={filteredItems}
            searchQuery={searchQuery}
            onSelectItem={handleSelectProduct}
          />
        </section>

        <CartPanel
          cart={cart}
          totals={totals}
          selectedLineId={selectedLineId}
          shiftOpen={Boolean(openShift)}
          configBlocked={configBlocked}
          uomOptionsBySku={uomOptionsBySku}
          onSelectLine={(id) => posCartStore.getState().selectLine(id)}
          onIncrementLine={(id) => {
            posCartStore.getState().incrementLine(id)
          }}
          onDecrementLine={(id) => {
            posCartStore.getState().decrementLine(id)
          }}
          onSetQty={(id, q) => {
            const res = posCartStore.getState().setQty(id, q)
            return res.ok ? null : res.error
          }}
          onChangeUom={(id, opt) => {
            const res = posCartStore.getState().changeUom(id, {
              uomId: opt.uom.id,
              code: opt.uom.code,
              factor: opt.skuUom.conversion_factor,
              allowFraction: opt.uom.allow_fraction,
              price: opt.price,
            })
            return res.ok ? null : res.error
          }}
          onOpenPriceEdit={(line) => setOpenPriceModal({ mode: 'EDIT', line })}
          onOpenLineDiscount={(line) => setDiscountModal({ kind: 'LINE', line })}
          onOpenBillDiscount={() => setDiscountModal({ kind: 'BILL' })}
          onOpenCustomer={() => setCustomerModalOpen(true)}
          onRemoveLine={(id) => posCartStore.getState().removeLine(id)}
          onPay={handlePay}
        />
      </div>

      {variantModal ? (
        <Suspense fallback={null}>
          <LazyVariantPickerDialog
            open={Boolean(variantModal)}
            product={variantModal.product}
            options={variantModal.options}
            onOpenChange={(open) => {
              if (!open) setVariantModal(null)
            }}
            onSelectSku={(opt) => {
              addItemForSku(variantModal.product, opt.sku, opt.price)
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
              if (!open) setOpenPriceModal(null)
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
              if (!open) setDiscountModal(null)
            }}
            onApply={(disc, approval) => {
              void handleApplyDiscount(disc, approval)
            }}
          />
        </Suspense>
      ) : null}

      {customerModalOpen ? (
        <Suspense fallback={null}>
          <LazyCustomerDialog
            open={customerModalOpen}
            initialCustomer={cart.customer}
            onOpenChange={setCustomerModalOpen}
            onSave={(cust) => {
              posCartStore.getState().setCustomer(cust)
            }}
          />
        </Suspense>
      ) : null}

      {shortcutsOpen ? (
        <Suspense fallback={null}>
          <LazyShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
        </Suspense>
      ) : null}
    </PosWorkspaceShell>
  )
}
