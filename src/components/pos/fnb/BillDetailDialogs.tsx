import { lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import type { BillItemModifierInput } from '~/lib/contracts'
import { ChangeTableDialog } from '~/components/pos/fnb/ChangeTableDialog'
import { HandoverDialog } from '~/components/pos/fnb/HandoverDialog'
import { ModifierSheet } from '~/components/pos/fnb/ModifierSheet'
import { VoidItemDialog } from '~/components/pos/fnb/VoidItemDialog'
import type { useBillDetailModals } from '~/components/pos/fnb/use-bill-detail-modals'
import { buildCartItemForSku } from '~/components/pos/sell/cart-item'
import type { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import {
  setBillCustomer,
  setBillDiscount,
  setBillItemModifiers,
  setBillTable,
  voidBillItem,
} from '~/pos/data/bill.repo'
import { listProductModifierGroupsWithOptions } from '~/pos/data/table.repo'
import type { SaleConfigSnapshot } from '~/lib/sales-calc'
import type { CartDiscount, ResolvedCartItem } from '~/pos/domain/cart'
import { resolveItemTax } from '~/pos/domain/item-tax'
import type { buildBillDiscountCart } from './bill-panel-items'
import type { useBillDetailData } from './useBillDetailData'
import type { useBillDetailDerived } from './useBillDetailDerived'
import type { useBillHandover } from './use-bill-handover'

const LazyCustomerDialog = lazy(() =>
  import('~/components/pos/sell/CustomerDialog').then((m) => ({ default: m.CustomerDialog })),
)
const LazyDiscountDialog = lazy(() =>
  import('~/components/pos/sell/DiscountDialog').then((m) => ({ default: m.DiscountDialog })),
)
const LazyOpenPriceDialog = lazy(() =>
  import('~/components/pos/sell/OpenPriceDialog').then((m) => ({ default: m.OpenPriceDialog })),
)
const LazyVariantPickerDialog = lazy(() =>
  import('~/components/pos/sell/VariantPickerDialog').then((m) => ({
    default: m.VariantPickerDialog,
  })),
)

type Shell = ReturnType<typeof usePosShellActions>
type BillData = ReturnType<typeof useBillDetailData>
type BillDerived = ReturnType<typeof useBillDetailDerived>

export interface BillDetailDialogsProps {
  billId: string
  modals: ReturnType<typeof useBillDetailModals>
  shell: Pick<Shell, 'clockBounds'>
  db: Shell['db']
  device: Shell['device']
  sessionStaff: Shell['sessionStaff']
  viewBill: BillDerived['viewBill']
  localBill: BillData['localBill']
  catalogItems: BillData['catalogItems']
  uomOptionsBySku: BillData['uomOptionsBySku']
  categoryTax: BillData['categoryTax']
  taxProfile?: SaleConfigSnapshot['taxProfile']
  tables: BillData['tables']
  roleLimitPct: BillData['roleLimitPct']
  cashierRegisters: BillDerived['cashierRegisters']
  dummyCartForDiscount: ReturnType<typeof buildBillDiscountCart>
  busyAction: boolean
  setErrorBanner: (message: string | null) => void
  addResolvedToBill: (
    resolved: ResolvedCartItem,
    opts?: { openPriceOverride?: number; modifiers?: BillItemModifierInput[]; qtyInput?: string; note?: string },
  ) => Promise<void>
  handleConfirmHandover: ReturnType<typeof useBillHandover>['handleConfirmHandover']
}

/** Every dialog of the bill detail screen; which one is open comes from `modals`. */
export function BillDetailDialogs({
  billId,
  modals,
  shell,
  db,
  device,
  sessionStaff,
  viewBill,
  localBill,
  catalogItems,
  uomOptionsBySku,
  categoryTax,
  taxProfile = 'NONE',
  tables,
  roleLimitPct,
  cashierRegisters,
  dummyCartForDiscount,
  busyAction,
  setErrorBanner,
  addResolvedToBill,
  handleConfirmHandover,
}: BillDetailDialogsProps) {
  const { t } = useTranslation()
  const {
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
  } = modals

  return (
    <>
      <Suspense fallback={null}>
        {variantModal ? (
          <LazyVariantPickerDialog
            open={true}
            product={variantModal.product}
            options={variantModal.options}
            onOpenChange={(o) => {
              if (!o) setVariantModal(null)
            }}
            onSelectSku={async (opt) => {
              const parentItem = catalogItems.find((c) => c.product.id === variantModal.product.id)
              setVariantModal(null)
              if (!parentItem || !db) return
              const resolved = buildCartItemForSku(
                parentItem.product,
                opt.sku,
                opt.price,
                uomOptionsBySku.get(opt.sku.id) ?? [],
                categoryTax,
              )
              if (!resolved) {
                setErrorBanner(t('pos.sell.uomMissing', { name: parentItem.product.name }))
                return
              }
              const taxCheck = resolveItemTax(taxProfile, resolved)
              if (!taxCheck.ok) {
                setErrorBanner(t('pos.sell.taxUnresolved', { name: resolved.itemName }))
                return
              }
              const groups = await listProductModifierGroupsWithOptions(db, parentItem.product.id)
              if (groups.length > 0) {
                setModModal({ mode: 'ADD', resolved, groups })
              } else {
                await addResolvedToBill(resolved)
              }
            }}
          />
        ) : null}

        {openPriceItem ? (
          <LazyOpenPriceDialog
            open={true}
            productName={openPriceItem.itemName}
            initialPrice={null}
            onOpenChange={(o) => {
              if (!o) setOpenPriceItem(null)
            }}
            onConfirm={async (price) => {
              const target = openPriceItem
              setOpenPriceItem(null)
              await addResolvedToBill(target, { openPriceOverride: price })
            }}
          />
        ) : null}

        {customerOpen ? (
          <LazyCustomerDialog
            open={true}
            initialCustomer={{
              ...(viewBill?.customer_name ? { name: viewBill.customer_name } : {}),
              ...(localBill?.bill.customer_phone ? { phone: localBill.bill.customer_phone } : {}),
            }}
            onOpenChange={setCustomerOpen}
            onSave={(cust) => {
              if (!db || !sessionStaff) return
              void setBillCustomer(db, {
                billId,
                customerName: cust?.name ?? null,
                customerPhone: cust?.phone ?? null,
                staffId: sessionStaff.staffId,
              })
            }}
          />
        ) : null}

        {discountModalTarget && device && sessionStaff ? (
          <LazyDiscountDialog
            open={true}
            target={
              discountModalTarget.kind === 'BILL'
                ? { kind: 'BILL' }
                : {
                    kind: 'LINE',
                    line: dummyCartForDiscount.lines.find(
                      (l) => l.id === discountModalTarget.item.id,
                    ) ?? dummyCartForDiscount.lines[0]!,
                  }
            }
            cart={dummyCartForDiscount}
            roleLimitPct={roleLimitPct}
            db={db}
            outletId={device.outlet_id}
            deviceId={device.device_id}
            registerId={device.register_id}
            requesterId={sessionStaff.staffId}
            trustedNowMs={shell.clockBounds.trustedNowMs}
            maxSeenMs={shell.clockBounds.maxSeenMs}
            onOpenChange={(o) => {
              if (!o) setDiscountModalTarget(null)
            }}
            onApply={(disc: CartDiscount | null, approval) => {
              if (!db || !sessionStaff || !discountModalTarget) return
              const payloadDisc =
                disc === null
                  ? null
                  : disc.type === 'PERCENT'
                    ? { type: 'PERCENT' as const, pct: disc.pct ?? '0' }
                    : { type: 'NOMINAL' as const, input: disc.input ?? 0 }
              void setBillDiscount(db, {
                billId,
                itemId: discountModalTarget.kind === 'ITEM' ? discountModalTarget.item.id : null,
                discount: payloadDisc,
                staffId: sessionStaff.staffId,
                approval,
              })
            }}
          />
        ) : null}
      </Suspense>

      {modModal ? (
        <ModifierSheet
          open={true}
          mode={modModal.mode}
          itemName={modModal.mode === 'ADD' ? modModal.resolved.itemName : modModal.itemName}
          baseUnitPrice={
            modModal.mode === 'ADD'
              ? modModal.resolved.price.kind === 'PRICE'
                ? modModal.resolved.price.price
                : (modModal.openPriceOverride ?? 0)
              : modModal.baseUnitPrice
          }
          groups={modModal.groups}
          initialSelected={modModal.mode === 'EDIT' ? modModal.initialSelected : []}
          onOpenChange={(o) => {
            if (!o) setModModal(null)
          }}
          onSubmit={async ({ modifiers, qtyInput, note }) => {
            if (!db || !sessionStaff) return
            const snapModal = modModal
            setModModal(null)
            if (snapModal.mode === 'ADD') {
              await addResolvedToBill(snapModal.resolved, {
                modifiers,
                qtyInput,
                note,
                openPriceOverride: snapModal.openPriceOverride,
              })
            } else {
              await setBillItemModifiers(db, {
                billId,
                itemId: snapModal.billItemId,
                modifiers,
                staffId: sessionStaff.staffId,
              })
            }
          }}
        />
      ) : null}

      {voidModalItem ? (
        <VoidItemDialog
          open={true}
          itemName={voidModalItem.itemName}
          onOpenChange={(o) => {
            if (!o) setVoidModalItem(null)
          }}
          onConfirm={async (reasonText) => {
            if (!db || !sessionStaff) return
            const item = voidModalItem
            setVoidModalItem(null)
            await voidBillItem(db, {
              billId,
              itemId: item.id,
              reasonText,
              staffId: sessionStaff.staffId,
            })
          }}
        />
      ) : null}

      <ChangeTableDialog
        open={tableModalOpen}
        onOpenChange={setTableModalOpen}
        tables={tables}
        currentTableId={viewBill?.table_id}
        onSelect={(tableId) => {
          if (!db || !sessionStaff) return
          void setBillTable(db, { billId, tableId, staffId: sessionStaff.staffId })
        }}
      />

      <HandoverDialog
        open={handoverOpen}
        billRef={viewBill?.bill_ref ?? ''}
        cashierRegisters={cashierRegisters}
        submitting={busyAction}
        errorMessage={handoverError}
        onOpenChange={setHandoverOpen}
        onConfirm={handleConfirmHandover}
      />
    </>
  )
}
