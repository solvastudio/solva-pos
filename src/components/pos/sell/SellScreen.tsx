import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CartPanel } from '~/components/pos/sell/CartPanel'
import { buildCatalogSearchIndex, categoriesWithItems, categoryScope, matchesCatalogQuery } from '~/pos/domain/catalog-search'
import { CategoryTabs } from '~/components/pos/sell/CategoryTabs'
import { NoShiftBanner } from '~/components/pos/sell/NoShiftBanner'
import { InactiveUnitNotice } from '~/components/pos/shift/InactiveUnitNotice'
import { StaleShiftNotice } from '~/components/pos/shift/StaleShiftNotice'
import { useShiftStale } from '~/pos/hooks/use-shift-stale'
import { useUnitInactive } from '~/pos/hooks/use-unit-inactive'
import { isShiftRestricted } from '~/pos/domain/unit-status'
import { ProductGrid } from '~/components/pos/sell/ProductGrid'
import { neighbourLineId } from '~/components/pos/sell/scan-item'
import { SearchBar } from '~/components/pos/sell/SearchBar'
import { SellDialogs } from '~/components/pos/sell/SellDialogs'
import { chosenByProduct } from '~/components/pos/sell/chosen-products'
import { ProductSearchDialog } from '~/components/pos/sell/ProductSearchDialog'
import { SellScrollFabs } from '~/components/pos/sell/SellScrollFabs'
import { usePosMain } from '~/components/pos/shell/shell-slots'
import { useRememberedState } from '~/components/pos/view-memory'
import { useLang } from '~/hooks/use-lang'
import { cn } from '~/lib/cn'
import { formatMoney } from '~/lib/kernel'
import { can } from '~/pos/session/permissions'
import { useSellAdd } from '~/components/pos/sell/use-sell-add'
import { useSellCatalog } from '~/components/pos/sell/use-sell-catalog'
import { useSellDialogs } from '~/components/pos/sell/use-sell-dialogs'
import { useFullSearch } from '~/components/pos/sell/use-full-search'
import { useSellSession } from '~/components/pos/sell/use-sell-session'
import { useWedgeScanner } from '~/components/pos/sell/use-wedge-scanner'
import { ShellHeaderAction, ShellNotice } from '~/components/pos/shell/shell-slots'
import { Button } from '~/components/ui/Button'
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
  const { db, device, sessionStaff, openShift, shiftLoading, navigate } = shell

  const searchInputRef = useRef<HTMLInputElement | null>(null)

  const cart = useCart((s) => s.cart)
  const lines = useCartLines()
  const stale = useShiftStale(db, openShift, shell.outlet)
  const unitInactive = useUnitInactive(db, device)
  const restricted = isShiftRestricted(openShift, unitInactive)
  const mayOpenShift = can('openCloseShift')
  const selectedLineId = useSelectedCartLineId()
  const totals = useCartTotals()

  const { catalog, loadFailed: catalogLoadFailed, loading: catalogLoading } = useSellCatalog(db, device?.outlet_id ?? null)
  const { categories, catalogItems, uomOptionsBySku, barcodesBySkuId } = catalog

  const { locale } = useLang()
  // Remembered until this transaction ends: a new cart gets a new finalize id.
  const [selectedCategoryId, setSelectedCategoryId] = useRememberedState<string | null>(
    `sell:category:${cart.finalizeId}`,
    null,
  )
  const main = usePosMain()
  const [searchArea, setSearchArea] = useState<HTMLDivElement | null>(null)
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

  const full = useFullSearch(searchIndex)
  const { phone } = full

  const chosen = useMemo(
    () =>
      chosenByProduct(
        lines.map((line) => ({
          productId: line.productId,
          lineId: line.id,
          uomKey: line.uomId ?? line.uomCode,
          qty: line.qty,
        })),
      ),
    [lines],
  )

  function openFullSearch() {
    setFeedbackError(null)
    full.setQuery('')
    full.setOpen(true)
  }

  const { handleBarcodeScan, addItemForSku, handleSelectProduct, handleSearchSubmit } = useSellAdd({
    db,
    outletId: device?.outlet_id ?? null,
    catalog,
    searchQuery: full.open ? full.query : searchQuery,
    setSearchQuery: full.open ? full.setQuery : setSearchQuery,
    filteredItems: full.open ? full.results : filteredItems,
    setFeedbackError,
    blockedMessage:
      !openShift && !shiftLoading
        ? t('pos.shift.bannerRequiredTitle')
        : restricted
          ? t('pos.shift.restrictedSale')
          : stale && lines.length === 0
            ? t('pos.shift.staleTitle')
            : null,
    dialogs,
  })

  useWedgeScanner(handleBarcodeScan, () => {
    setSearchQuery('')
    full.setQuery('')
  })

  const handlePay = useCallback(() => {
    if (!openShift || configBlocked || restricted || lines.length === 0) return
    void posCartStore.getState().flushDraft().then(() => {
      void navigate({ to: '/$tenant/pos/pay' })
    })
  }, [configBlocked, lines.length, navigate, openShift, restricted])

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
    <>
      <ShellHeaderAction>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="hidden sm:inline-flex"
          onClick={() => dialogs.setShortcutsOpen(true)}
        >
          {t('pos.shellNav.shortcuts')}
        </Button>
      </ShellHeaderAction>
      {(!openShift && !shiftLoading) || stale || restricted || configBlocked ? (
        <ShellNotice>
          <div className="flex shrink-0 flex-col gap-2 px-3 pt-3 sm:px-4">
            {!openShift && !shiftLoading ? <NoShiftBanner canOpen={mayOpenShift} /> : null}
            {restricted ? <InactiveUnitNotice textKey="pos.shift.restrictedNotice" /> : null}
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
        </ShellNotice>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:overflow-hidden phone:min-h-auto phone:flex-auto">
        <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3 sm:p-4 phone:min-h-auto phone:flex-auto">
          <div ref={setSearchArea}>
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
              onActivate={
                phone
                  ? () => {
                      // Blur first, so closing the search does not bring the keyboard back.
                      searchInputRef.current?.blur()
                      openFullSearch()
                    }
                  : undefined
              }
            />
          </div>

          {/* The message sticks with the tabs: on phones the list scrolls, and it must stay in sight. */}
          <div
            className={cn(
              'flex flex-col gap-2 phone:sticky phone:top-0 phone:z-sticky phone:-mx-3 phone:bg-app phone:px-3 phone:py-2',
              !feedbackError && 'compact:static',
            )}
          >
            {feedbackError ? (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-card border border-danger-line bg-danger-soft px-3 py-2 text-body text-danger-ink"
              >
                <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
                <span>{feedbackError}</span>
              </div>
            ) : null}
            <CategoryTabs
              categories={tabCategories}
              selectedCategoryId={selectedCategoryId}
              onSelect={setSelectedCategoryId}
            />
          </div>

          <ProductGrid
            items={filteredItems}
            searchQuery={searchQuery}
            onSelectItem={handleSelectProduct}
            loading={catalogLoading}
            scrollParent={phone && main ? main : undefined}
            memoryKey={`sell:scroll:${cart.finalizeId}`}
          />
        </section>

        <CartPanel
          cart={cart}
          totals={totals}
          selectedLineId={selectedLineId}
          shiftOpen={Boolean(openShift)}
          shiftLoading={shiftLoading}
          onOpenShift={
            mayOpenShift ? () => void navigate({ to: '/$tenant/pos/shift/open' }) : undefined
          }
          configBlocked={configBlocked || restricted}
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
      {phone ? (
        <SellScrollFabs
          watch={searchArea}
          root={main}
          onSearch={openFullSearch}
          onScanned={(code) => {
            void handleBarcodeScan(code)
          }}
        />
      ) : null}
      {phone ? (
        <ProductSearchDialog
          open={full.open}
          onOpenChange={(open) => {
            full.setOpen(open)
            if (!open) setFeedbackError(null)
          }}
          query={full.query}
          onQueryChange={(value) => {
            setFeedbackError(null)
            full.setQuery(value)
          }}
          onSubmit={() => {
            void handleSearchSubmit()
          }}
          onScanned={(code) => {
            void handleBarcodeScan(code)
          }}
          results={full.results}
          onSelect={handleSelectProduct}
          errorMessage={feedbackError}
          chosen={chosen}
          onRemoveOne={(lineId) => {
            posCartStore.getState().decrementLine(lineId)
          }}
          summary={`${t('pos.cart.itemsCount', { count: totals.itemCount })} · ${formatMoney(totals.calc.grandTotal, locale)}`}
        />
      ) : null}
    </>
  )
}
