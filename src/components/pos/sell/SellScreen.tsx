import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CartPanel } from '~/components/pos/sell/CartPanel'
import { buildCatalogSearchIndex, categoriesWithItems, categoryScope, matchesCatalogQuery } from '~/pos/domain/catalog-search'
import { CategoryTabs } from '~/components/pos/sell/CategoryTabs'
import { NoShiftBanner } from '~/components/pos/sell/NoShiftBanner'
import { StaleShiftNotice } from '~/components/pos/shift/StaleShiftNotice'
import { useShiftStale } from '~/pos/hooks/use-shift-stale'
import { ProductGrid } from '~/components/pos/sell/ProductGrid'
import { neighbourLineId } from '~/components/pos/sell/scan-item'
import { SearchBar } from '~/components/pos/sell/SearchBar'
import { SellDialogs } from '~/components/pos/sell/SellDialogs'
import { useSellAdd } from '~/components/pos/sell/use-sell-add'
import { useSellCatalog } from '~/components/pos/sell/use-sell-catalog'
import { useSellDialogs } from '~/components/pos/sell/use-sell-dialogs'
import { useSellSession } from '~/components/pos/sell/use-sell-session'
import { useWedgeScanner } from '~/components/pos/sell/use-wedge-scanner'
import { PosWorkspaceShell } from '~/components/pos/shell/PosWorkspaceShell'
import { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { CircleAlert, TriangleAlert } from '~/components/ui/icons'
import type { BootResult } from '~/pos/boot/boot'
import { useCart, useCartLines, useSelectedCartLineId } from '~/pos/hooks/use-cart'
import { useCartTotals } from '~/pos/hooks/use-cart-totals'
import { useSellShortcuts } from '~/pos/hooks/use-shortcuts'
import { posCartStore } from '~/pos/state/cart-store'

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
  const stale = useShiftStale(db, openShift, shell.outlet)
  const selectedLineId = useSelectedCartLineId()
  const totals = useCartTotals()

  const { catalog, loadFailed: catalogLoadFailed } = useSellCatalog(db, device?.outlet_id ?? null)
  const { categories, catalogItems, uomOptionsBySku, barcodesBySkuId } = catalog

  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [feedbackError, setFeedbackError] = useState<string | null>(null)

  const dialogs = useSellDialogs()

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

  const tabCategories = useMemo(() => categoriesWithItems(categories, catalogItems), [categories, catalogItems])
  const searchIndex = useMemo(
    () => buildCatalogSearchIndex(catalogItems, barcodesBySkuId),
    [catalogItems, barcodesBySkuId],
  )
  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const scope = categoryScope(categories, selectedCategoryId)
    return searchIndex
      .filter((entry) => {
        if (scope && !scope.has(entry.item.product.category_id ?? '')) {
          return false
        }
        return matchesCatalogQuery(entry, q)
      })
      .map((entry) => entry.item)
  }, [categories, searchIndex, searchQuery, selectedCategoryId])

  const { handleBarcodeScan, addItemForSku, handleSelectProduct, handleSearchSubmit } = useSellAdd({
    db,
    outletId: device?.outlet_id ?? null,
    catalog,
    searchQuery,
    setSearchQuery,
    filteredItems,
    setFeedbackError,
    blockedMessage: stale && lines.length === 0 ? t('pos.shift.staleTitle') : null,
    dialogs,
  })

  useWedgeScanner(handleBarcodeScan, () => setSearchQuery(''))

  const handlePay = useCallback(() => {
    if (!openShift || configBlocked || lines.length === 0) return
    void posCartStore.getState().flushDraft().then(() => {
      void navigate({ to: '/$tenant/pos/pay' })
    })
  }, [configBlocked, lines.length, navigate, openShift])

  function selectNeighbourLine(step: 1 | -1) {
    const id = neighbourLineId(lines, selectedLineId, step)
    if (id) posCartStore.getState().selectLine(id)
  }

  useSellShortcuts({
    onFocusSearch: () => searchInputRef.current?.focus(),
    onPay: handlePay,
    onSelectPrevLine: () => selectNeighbourLine(-1),
    onSelectNextLine: () => selectNeighbourLine(1),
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
      if (!dialogs.closeTop()) setSearchQuery('')
    },
    onOpenShortcuts: () => dialogs.setShortcutsOpen(true),
  })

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
      onOpenShortcuts={() => dialogs.setShortcutsOpen(true)}
      notice={
        !openShift || stale || configBlocked ? (
          <div className="flex shrink-0 flex-col gap-2 px-3 pt-3 sm:px-4">
            {!openShift ? <NoShiftBanner /> : null}
            {stale ? <StaleShiftNotice /> : null}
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
          </div>
        ) : null
      }
    >
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:overflow-hidden">
        <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3 sm:p-4">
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
            categories={tabCategories}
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
          onOpenPriceEdit={(line) => dialogs.setOpenPriceModal({ mode: 'EDIT', line })}
          onOpenLineDiscount={(line) => dialogs.setDiscountModal({ kind: 'LINE', line })}
          onOpenBillDiscount={() => dialogs.setDiscountModal({ kind: 'BILL' })}
          onOpenCustomer={() => dialogs.setCustomerModalOpen(true)}
          onRemoveLine={(id) => posCartStore.getState().removeLine(id)}
          onPay={handlePay}
        />
      </div>

      <SellDialogs
        dialogs={dialogs}
        cart={cart}
        roleLimitPct={roleLimitPct}
        shell={shell}
        onSelectSku={addItemForSku}
      />
    </PosWorkspaceShell>
  )
}
