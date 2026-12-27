import { useEffect, useMemo, useState } from 'react'
import { useReturnTo } from '~/hooks/use-return-to'
import { useTranslation } from 'react-i18next'
import type { BillItemModifierInput } from '~/lib/contracts'
import { BillCatalogPane } from '~/components/pos/fnb/BillCatalogPane'
import { BillDetailDialogs } from '~/components/pos/fnb/BillDetailDialogs'
import { BillPanel } from '~/components/pos/fnb/BillPanel'
import type { BillPanelItemView } from '~/components/pos/fnb/BillItemRow'
import { useBillDetailModals } from '~/components/pos/fnb/use-bill-detail-modals'
import { ChildBillList } from '~/components/pos/fnb/ChildBillList'
import { buildCartItemForSku } from '~/components/pos/sell/cart-item'
import type { SellCatalogItem } from '~/components/pos/sell/types'
import { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { chosenByProduct } from '~/components/pos/sell/chosen-products'
import { ProductSearchDialog } from '~/components/pos/sell/ProductSearchDialog'
import { SellScrollFabs } from '~/components/pos/sell/SellScrollFabs'
import { useFullSearch } from '~/components/pos/sell/use-full-search'
import { usePosMain } from '~/components/pos/shell/shell-slots'
import { Dialog } from '~/components/ui/Dialog'
import { useLang } from '~/hooks/use-lang'
import { formatMoney, parseQty } from '~/lib/kernel'
import { Button } from '~/components/ui/Button'
import { useToast } from '~/components/ui/Toast'
import { buildCatalogSearchIndex, categoriesWithItems, categoryScope, matchesCatalogQuery } from '~/pos/domain/catalog-search'
import type { BootResult } from '~/pos/boot/boot'
import { isOthersShift } from '~/pos/domain/shift-access'
import { can } from '~/pos/session/permissions'
import {
  addBillItem,
  BillRepoError,
  cancelBill,
  changeBillItemQty,
  printPrebill,
} from '~/pos/data/bill.repo'
import { listProductModifierGroupsWithOptions } from '~/pos/data/table.repo'
import { canAddItem } from '~/pos/domain/bill-guards'
import type { ResolvedCartItem } from '~/pos/domain/cart'
import { resolveItemTax } from '~/pos/domain/item-tax'
import { useBillTaxLookup } from '~/pos/hooks/use-bill-tax-lookup'
import { useSyncState } from '~/pos/hooks/use-sync-state'
import { kickActivePrintQueue } from '~/pos/printing/runtime'
import { buildBillDiscountCart } from './bill-panel-items'
import { useBillDetailData } from './useBillDetailData'
import { useBillDetailDerived } from './useBillDetailDerived'
import { useBillHandover } from './use-bill-handover'

export interface BillDetailScreenProps {
  tenant: string
  billId: string
  bootResult: BootResult
}

export function BillDetailScreen({ tenant, billId, bootResult }: BillDetailScreenProps) {
  const { t } = useTranslation()
  const { show: showToast } = useToast()
  const shell = usePosShellActions(tenant, bootResult)
  const returnTo = useReturnTo(tenant)
  const { syncState } = useSyncState()

  const db = shell.db
  const device = shell.device
  const sessionStaff = shell.sessionStaff
  const isOnline = syncState.conn !== 'OFFLINE'

  const {
    localBill,
    snapshotBill,
    parentLocalBill,
    siblingBills,
    loaded,
    tables,
    registers,
    categories,
    catalogItems,
    uomOptionsBySku,
    barcodesBySkuId,
    priceMap,
    categoryTax,
    roleLimitPct,
    configState,
    pendingOutboxCount,
  } = useBillDetailData({
    billId,
    db,
    device,
    sessionStaff,
    pendingQueueCount: syncState.queue.pending,
  })

  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [errorBanner, setErrorBanner] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState(false)
  const { locale } = useLang()
  const main = usePosMain()
  const [searchArea, setSearchArea] = useState<HTMLDivElement | null>(null)
  // Holds the bill whose order list is open, so switching bills falls back to the menu.
  const [billViewFor, setBillViewFor] = useState<string | null>(null)

  const modals = useBillDetailModals()
  const {
    setVariantModal,
    setOpenPriceItem,
    setModModal,
    setVoidModalItem,
    setCustomerOpen,
    setTableModalOpen,
    setDiscountModalTarget,
    setHandoverOpen,
    setHandoverError,
  } = modals

  const taxLookup = useBillTaxLookup(db, device?.outlet_id ?? null)

  const {
    activeSource,
    viewBill,
    editCheck,
    isEqualShare,
    panelItems,
    effectiveConfig,
    totals,
    cashierRegisters,
    handoverCheck,
    canPayBill,
  } = useBillDetailDerived({
    localBill,
    snapshotBill,
    parentLocalBill,
    registers,
    configState,
    pendingOutboxCount,
    device,
    isOnline,
    hasOpenShift: Boolean(shell.openShift) && !isOthersShift(shell.openShift, shell.sessionStaff?.staffId),
    taxLookup,
  })

  const tabCategories = useMemo(() => categoriesWithItems(categories, catalogItems), [categories, catalogItems])
  const searchIndex = useMemo(
    () => buildCatalogSearchIndex(catalogItems, barcodesBySkuId),
    [catalogItems, barcodesBySkuId],
  )
  const visibleGridItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const scope = categoryScope(categories, selectedCategoryId)
    return searchIndex
      .filter(
        (entry) =>
          (!scope || scope.has(entry.item.product.category_id ?? '')) &&
          matchesCatalogQuery(entry, q),
      )
      .map((entry) => entry.item)
  }, [categories, searchIndex, searchQuery, selectedCategoryId])

  const {
    phone,
    open: searchOpen,
    setOpen: setSearchOpen,
    query: fullQuery,
    setQuery: setFullQuery,
    results: fullResults,
  } = useFullSearch(searchIndex)

  useEffect(() => {
    setSelectedCategoryId(null)
    setSearchQuery('')
    setSearchOpen(false)
    setBillViewFor(null)
  }, [billId, setSearchOpen])

  const chosen = useMemo(() => {
    const source: ReadonlyArray<{
      product_id?: string | null
      id: string
      uom_code: string
      qty: string
      status: string
    }> = isEqualShare && parentLocalBill ? parentLocalBill.items : (activeSource?.data.items ?? [])
    return chosenByProduct(
      source
        .filter((item) => item.status === 'ACTIVE')
        .map((item) => ({
          productId: item.product_id,
          lineId: item.id,
          uomKey: item.uom_code,
          qty: parseQty(item.qty),
        })),
    )
  }, [activeSource, isEqualShare, parentLocalBill])

  function openFullSearch() {
    setErrorBanner(null)
    setFullQuery('')
    setSearchOpen(true)
  }

  async function addResolvedToBill(
    resolved: ResolvedCartItem,
    opts?: { openPriceOverride?: number; modifiers?: BillItemModifierInput[]; qtyInput?: string; note?: string },
  ) {
    if (!db || !sessionStaff) return
    const taxCheck = resolveItemTax(effectiveConfig.config.taxProfile, resolved)
    if (!taxCheck.ok) {
      setErrorBanner(t('pos.sell.taxUnresolved', { name: resolved.itemName }))
      return
    }
    setErrorBanner(null)
    try {
      await addBillItem(db, {
        billId,
        item: resolved,
        isAvailable: canAddItem(true).ok,
        qtyInput: opts?.qtyInput ?? '1',
        openPriceOverride: opts?.openPriceOverride,
        modifiers: opts?.modifiers ?? [],
        note: opts?.note,
        staffId: sessionStaff.staffId,
      })
    } catch (err) {
      if (err instanceof BillRepoError && err.code === 'ITEM_UNAVAILABLE') {
        setErrorBanner(t('pos.bill.itemUnavailable'))
      } else {
        setErrorBanner(t('pos.pay.errorGeneric'))
      }
    }
  }

  const mayEditBill = can('editBill')

  async function handleSelectProduct(item: SellCatalogItem) {
    if (!editCheck.ok || !db) return
    if (!mayEditBill) {
      setErrorBanner(t('pos.bill.noPermission'))
      return
    }
    const uomId = item.baseUom?.id ?? item.product.base_uom_id
    if (item.skus.length > 1) {
      setVariantModal({
        product: item.product,
        options: item.skus.map((s) => ({
          sku: s,
          price: priceMap.get(`${s.id}::${uomId}`) ?? { kind: 'NO_PRICE' },
        })),
      })
      return
    }
    const resolved = buildCartItemForSku(
      item.product,
      item.defaultSku,
      item.price,
      uomOptionsBySku.get(item.defaultSku.id) ?? [],
      categoryTax,
    )
    if (!resolved) {
      setErrorBanner(t('pos.sell.uomMissing', { name: item.product.name }))
      return
    }
    const taxCheck = resolveItemTax(effectiveConfig.config.taxProfile, resolved)
    if (!taxCheck.ok) {
      setErrorBanner(t('pos.sell.taxUnresolved', { name: resolved.itemName }))
      return
    }
    if (item.price.kind === 'OPEN_PRICE') {
      setOpenPriceItem(resolved)
      return
    }
    const groups = await listProductModifierGroupsWithOptions(db, item.product.id)
    if (groups.length > 0) {
      setModModal({ mode: 'ADD', resolved, groups })
      return
    }
    await addResolvedToBill(resolved)
  }

  async function handleEditModifiers(item: BillPanelItemView) {
    if (!db || activeSource?.kind !== 'local') return
    const localIt = activeSource.data.items.find((i) => i.id === item.id)
    if (!localIt?.product_id) return
    const groups = await listProductModifierGroupsWithOptions(db, localIt.product_id, {
      keepModifierIds: new Set(localIt.modifiers.map((m) => m.modifier_id)),
    })
    if (groups.length === 0) return
    const oldDelta = localIt.modifiers.reduce((s, m) => s + m.price_delta * m.qty, 0)
    setModModal({
      mode: 'EDIT',
      billItemId: localIt.id,
      itemName: localIt.item_name,
      baseUnitPrice: Math.max(0, localIt.unit_price - oldDelta),
      groups,
      initialSelected: localIt.modifiers.map((m) => ({
        modifier_id: m.modifier_id,
        name: m.name,
        price_delta: m.price_delta,
        qty: m.qty,
      })),
    })
  }

  const { handleConfirmHandover, handleCancelHandover } = useBillHandover({
    db,
    staffId: sessionStaff?.staffId ?? null,
    billId,
    lastEventSeq: viewBill?.last_event_seq ?? null,
    isOnline,
    onSyncNow: shell.handleSyncNow,
    setBusyAction,
    setHandoverError,
    setHandoverOpen,
  })

  const dummyCartForDiscount = buildBillDiscountCart(billId, panelItems, effectiveConfig, new Date().toISOString())

  const tableObj = tables.find((tbl) => tbl.id === viewBill?.table_id)
  const targetRegObj = registers.find((r) => r.id === viewBill?.handover_target_register_id)

  const summary = viewBill
    ? `${t('pos.cart.itemsCount', { count: totals.activeItemCount })} · ${
        configState?.ok === false ? '—' : formatMoney(totals.calc.grandTotal, locale)
      }`
    : ''

  const billPanel = viewBill ? (
          <BillPanel
            billRef={viewBill.bill_ref}
            tableLabel={tableObj ? (tableObj.area ? `${tableObj.code} — ${tableObj.area}` : tableObj.code) : viewBill.table_id}
            customerName={viewBill.customer_name}
            isAwaitingPayment={viewBill.is_awaiting_payment}
            handoverStatus={viewBill.handover_status}
            handoverTargetLabel={targetRegObj?.name ?? targetRegObj?.code ?? null}
            editable={editCheck.ok}
            itemsEditable={editCheck.ok && !isEqualShare && mayEditBill}
            readOnlyReason={editCheck.ok ? null : editCheck.reason}
            shareBadge={
              isEqualShare && localBill?.bill.share_index && localBill?.bill.share_count
                ? t('pos.bill.shareBadge', {
                    index: localBill.bill.share_index,
                    count: localBill.bill.share_count,
                  })
                : null
            }
            siblingListNode={
              siblingBills.length > 0 ? (
                <ChildBillList
                  currentBillId={billId}
                  childrenBills={siblingBills}
                  onSelectBill={(id) =>
                    void shell.navigate({ to: '/$tenant/pos/bill/$billId', params: { billId: id } })
                  }
                />
              ) : null
            }
            updatedAt={viewBill.last_event_at}
            timeZone={shell.outlet?.timezone}
            canCancelHandover={
              viewBill.handover_status === 'PENDING' &&
              viewBill.lease_device_id === device?.device_id
            }
            canSplit={editCheck.ok && !isEqualShare && totals.activeItemCount > 0}
            canMerge={editCheck.ok && !localBill?.bill.parent_bill_id && !isEqualShare}
            items={panelItems}
            totals={totals}
            taxProfile={effectiveConfig.config.taxProfile}
            taxRate={effectiveConfig.config.taxRate}
            ppnRate={effectiveConfig.config.ppnRate}
            pb1Rate={effectiveConfig.config.pb1Rate}
            pendingOutboxCount={pendingOutboxCount}
            isWaiter={device?.register_type === 'WAITER' || !can('createSale')}
            handoverAllowed={can('handoverBill')}
            voidAllowed={can('voidBillItem')}
            cancelAllowed={mayEditBill}
            canPayBill={canPayBill}
            taxUnavailable={configState?.ok === false}
            handoverCheck={handoverCheck}
            busyAction={busyAction}
            onOpenCustomer={() => setCustomerOpen(true)}
            onOpenBillDiscount={() => setDiscountModalTarget({ kind: 'BILL' })}
            onOpenChangeTable={() => setTableModalOpen(true)}
            onOpenSplit={() =>
              void shell.navigate({ to: '/$tenant/pos/bill/$billId/split', params: { billId } })
            }
            onOpenMerge={() =>
              void shell.navigate({ to: '/$tenant/pos/bill/$billId/merge', params: { billId } })
            }
            onChangeQty={(itemId, qty) => {
              if (!db || !sessionStaff) return
              void changeBillItemQty(db, {
                billId,
                itemId,
                qtyInput: qty,
                staffId: sessionStaff.staffId,
              })
            }}
            onEditModifiers={(it) => void handleEditModifiers(it)}
            onOpenLineDiscount={(it) => setDiscountModalTarget({ kind: 'ITEM', item: it })}
            onRequestVoid={(it) => setVoidModalItem(it)}
            onPrintPrebill={() => {
              if (!db || !sessionStaff) return
              void printPrebill(db, { billId, staffId: sessionStaff.staffId }).then(() => {
                void kickActivePrintQueue()
                showToast({ tone: 'success', message: t('pos.bill.prebillSent') })
              })
            }}
            onOpenHandover={() => {
              setHandoverError(null)
              setHandoverOpen(true)
            }}
            onCancelHandover={() => void handleCancelHandover()}
            onCancelBill={() => {
              if (!db || !sessionStaff) return
              void cancelBill(db, { billId, staffId: sessionStaff.staffId }).then(() =>
                returnTo('/pos/tables'),
              )
            }}
            onPayBill={() => {
              void shell.navigate({ to: '/$tenant/pos/pay', search: { billId } })
            }}
          />
  ) : null

  return (
    <>
      {loaded && !viewBill ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6">
          <p className="text-body text-ink-soft">{t('pos.bill.billNotFound')}</p>
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() =>
              returnTo('/pos/tables')
            }
          >
            {t('pos.bill.backToTables')}
          </Button>
        </div>
      ) : viewBill ? (
        <div className="flex min-h-0 flex-1 flex-col wide:flex-row phone:min-h-auto phone:flex-auto">
          <BillCatalogPane
            errorBanner={errorBanner}
            onBack={() =>
              returnTo('/pos/tables')
            }
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            categories={tabCategories}
            selectedCategoryId={selectedCategoryId}
            setSelectedCategoryId={setSelectedCategoryId}
            visibleGridItems={visibleGridItems}
            handleSelectProduct={handleSelectProduct}
            loading={!loaded}
            searchAreaRef={setSearchArea}
            onActivateSearch={
              phone
                ? () => {
                    // Blur first, so closing the search does not bring the keyboard back.
                    ;(document.activeElement as HTMLElement | null)?.blur()
                    openFullSearch()
                  }
                : undefined
            }
          />

          {phone ? (
            <div className="sticky bottom-0 z-sticky flex items-center justify-between gap-3 border-t border-line bg-surface p-3">
              <span className="min-w-0 truncate text-label font-semibold text-ink tabular-nums">{summary}</span>
              <Button type="button" variant="primary" size="lg" onClick={() => setBillViewFor(billId)}>
                {t('pos.bill.viewBill')}
              </Button>
            </div>
          ) : (
            billPanel
          )}
        </div>
      ) : null}

      <BillDetailDialogs
        billId={billId}
        modals={modals}
        shell={shell}
        db={db}
        device={device}
        sessionStaff={sessionStaff}
        viewBill={viewBill}
        localBill={localBill}
        catalogItems={catalogItems}
        uomOptionsBySku={uomOptionsBySku}
        categoryTax={categoryTax}
        taxProfile={effectiveConfig.config.taxProfile}
        tables={tables}
        roleLimitPct={roleLimitPct}
        cashierRegisters={cashierRegisters}
        dummyCartForDiscount={dummyCartForDiscount}
        busyAction={busyAction}
        setErrorBanner={setErrorBanner}
        addResolvedToBill={addResolvedToBill}
        handleConfirmHandover={handleConfirmHandover}
      />
      {phone && viewBill ? (
        <>
          <Dialog
            open={billViewFor === billId}
            onOpenChange={(open) => setBillViewFor(open ? billId : null)}
            title={t('pos.bill.viewBill')}
            variant="fullscreen"
          >
            <div className="flex min-h-full flex-col">{billPanel}</div>
          </Dialog>

          <SellScrollFabs watch={searchArea} root={main} onSearch={openFullSearch} />

          <ProductSearchDialog
            open={searchOpen}
            onOpenChange={(open) => {
              setSearchOpen(open)
              if (!open) setErrorBanner(null)
            }}
            query={fullQuery}
            onQueryChange={(value) => {
              setErrorBanner(null)
              setFullQuery(value)
            }}
            onSubmit={() => {
              const only = fullResults.length === 1 ? fullResults[0] : undefined
              if (only) void handleSelectProduct(only)
            }}
            results={fullResults}
            onSelect={(item) => void handleSelectProduct(item)}
            errorMessage={errorBanner}
            chosen={chosen}
            summary={summary}
          />
        </>
      ) : null}
    </>
  )
}
