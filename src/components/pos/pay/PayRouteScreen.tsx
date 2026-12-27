import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PosWorkspaceShell } from '~/components/pos/shell/PosWorkspaceShell'
import { formatPosOutletLabel } from '~/components/pos/shell/use-pos-shell-actions'
import { Button } from '~/components/ui/Button'
import { ErrorCodeBlock } from '~/components/ui/ErrorCodeBlock'
import { useTenantNavigate } from '~/hooks/use-tenant-navigate'
import { businessDate, type OutletTimezone } from '~/lib/kernel'
import { runtimeIdGenerator as payIdGen } from '~/lib/runtime-id'
import type { BootResult } from '~/pos/boot/boot'
import { getLocalBillWithItems, getBillOriginDate, listChildBillsByParent } from '~/pos/data/bill.repo'
import { StaleShiftNotice } from '~/components/pos/shift/StaleShiftNotice'
import { useShiftStale } from '~/pos/hooks/use-shift-stale'
import type { OutletRecord } from '~/pos/db/types'
import { getOutlet, listActivePaymentMethods, listActiveStaff, listRegisters } from '~/pos/data/master.repo'
import { setMeta } from '~/pos/data/meta.repo'
import type { PaymentMethodRecord } from '~/pos/db/types'
import { buildCartFromBill } from '~/pos/domain/bill-payment'
import { findUnresolvedBillItems } from '~/pos/domain/bill-tax'
import type { DetailedPaymentEntry } from '~/pos/domain/build-finalize-payload'
import type { CartState } from '~/pos/domain/cart'
import { buildConfigSnapshot } from '~/pos/domain/config-snapshot'
import { useBillTaxLookup } from '~/pos/hooks/use-bill-tax-lookup'
import { useCart } from '~/pos/hooks/use-cart'
import { useShift } from '~/pos/hooks/use-shift'
import { exportPending, triggerBlobDownload } from '~/pos/maintenance/export-pending'
import { clearSession, getSessionState } from '~/pos/session/session'
import { posCartStore } from '~/pos/state/cart-store'
import { finalizeSale, FinalizeSaleError } from '~/pos/usecases/sales/finalize-sale'
import { PaymentScreen } from './PaymentScreen'
import { reportLoadFailure } from '~/pos/state/load-failure'

export interface PayRouteScreenProps {
  tenant: string
  billId?: string
  bootResult: BootResult
}

export function PayRouteScreen({ tenant, billId, bootResult }: PayRouteScreenProps) {
  const { t } = useTranslation()
  const navigate = useTenantNavigate()
  const cleanSlug = tenant.toLowerCase()
  const sessionStaff = getSessionState().staff

  const db = bootResult.kind === 'READY' ? bootResult.db : null
  const device = bootResult.kind === 'READY' ? bootResult.device : null
  const tenantName =
    bootResult.kind === 'READY' && bootResult.tenant?.name ? bootResult.tenant.name : tenant

  const retailCart = useCart((s) => s.cart)
  const { openShift } = useShift(db, device?.register_id ?? null)
  const taxLookup = useBillTaxLookup(db, device?.outlet_id ?? null)

  const [billCart, setBillCart] = useState<CartState | null>(null)
  const [billLoaded, setBillLoaded] = useState(!billId)
  const [unresolvedNames, setUnresolvedNames] = useState<string | null>(null)
  const [taxUnavailable, setTaxUnavailable] = useState(false)
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodRecord[]>([])
  const [staffName, setStaffName] = useState('')
  const [outletLabel, setOutletLabel] = useState<string | undefined>(undefined)
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [storageFull, setStorageFull] = useState(false)
  const [billOrigin, setBillOrigin] = useState<{ outlet: OutletRecord; date: string } | null>(null)
  const stale = useShiftStale(db, openShift, billOrigin?.outlet ?? null)
  // A bill opened before the day changed may still be paid on the old shift (BR-SHF-014).
  const billBlocked =
    Boolean(billId) && stale && openShift !== null && billOrigin !== null && billOrigin.date > openShift.business_date

  useEffect(() => {
    if (device?.register_type === 'WAITER') {
      void navigate({ to: '/$tenant/pos/tables' })
    }
  }, [device?.register_type, navigate])

  useEffect(() => {
    if (!billId) {
      setBillCart(null)
      setBillLoaded(true)
      return
    }
    if (!db || !device) return
    let cancelled = false
    void Promise.all([getLocalBillWithItems(db, billId), getOutlet(db, device.outlet_id)]).then(
      async ([billWithItems, outlet]) => {
        if (cancelled) return
        if (!billWithItems || billWithItems.bill.status !== 'OPEN' || !outlet) {
          setBillLoaded(true)
          void navigate({ to: '/$tenant/pos/tables' })
          return
        }
        const originDate = await getBillOriginDate(db, billWithItems.bill)
        if (cancelled) return
        setBillOrigin({ outlet, date: originDate })
        const nowIso = new Date().toISOString()
        const bDate = businessDate(
          nowIso,
          outlet.timezone as OutletTimezone,
          outlet.day_cutoff_time.slice(0, 5),
        )
        const cfg = await buildConfigSnapshot(db, { outletId: outlet.id, businessDate: bDate })
        if (cancelled) return
        setTaxUnavailable(!cfg.ok)
        if (!cfg.ok) {
          setBillLoaded(true)
          return
        }
        if (cfg.config.taxProfile === 'PPN_PB1' && !taxLookup) {
          return
        }
        const unresolved = findUnresolvedBillItems(
          cfg.config.taxProfile,
          billWithItems.items.filter((i) => i.status === 'ACTIVE'),
          taxLookup,
        )
        if (unresolved.length > 0) {
          setUnresolvedNames(unresolved.map((u) => u.item_name).join(', '))
          setBillLoaded(true)
          return
        }
        setUnresolvedNames(null)
        const parentBillWithItems =
          billWithItems.bill.split_mode === 'EQUAL' && billWithItems.bill.parent_bill_id
            ? await getLocalBillWithItems(db, billWithItems.bill.parent_bill_id)
            : null
        const siblingBills =
          billWithItems.bill.parent_bill_id
            ? await listChildBillsByParent(db, billWithItems.bill.parent_bill_id)
            : []

        setBillCart(
          buildCartFromBill({
            billWithItems,
            parentBillWithItems,
            siblingBills,
            shiftId: openShift?.id ?? null,
            finalizeId: payIdGen.newId(),
            config: cfg.config,
            cashRoundingUnit: cfg.cashRoundingUnit,
            taxRateId: cfg.taxRateId,
            nowIso,
            taxLookup,
          }),
        )
        setBillLoaded(true)
      },
    )
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })
    return () => {
      cancelled = true
    }
  }, [billId, db, device, navigate, openShift?.id, taxLookup])

  const activeCart = billId ? billCart : retailCart

  useEffect(() => {
    if (!billId && retailCart.lines.length === 0) {
      void navigate({ to: '/$tenant/pos/sell' })
    }
  }, [billId, navigate, retailCart.lines.length])

  useEffect(() => {
    if (!db || !device || !sessionStaff) return
    let cancelled = false
    void Promise.all([
      listActivePaymentMethods(db),
      getOutlet(db, device.outlet_id),
      listRegisters(db, device.outlet_id),
      listActiveStaff(db),
    ]).then(([methods, outlet, regs, staff]) => {
      if (cancelled) return
      setPaymentMethods(methods)
      const st = staff.find((s) => s.id === sessionStaff.staffId)
      setStaffName(st?.display_name ?? '')
      const reg = regs.find((r) => r.id === device.register_id)
      if (outlet && reg) setOutletLabel(formatPosOutletLabel(outlet, reg))
    })
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })
    return () => {
      cancelled = true
    }
  }, [db, device, sessionStaff])

  async function handleComplete(payments: readonly DetailedPaymentEntry[]) {
    if (!db || !sessionStaff || !activeCart) return
    setSubmitting(true)
    setErrorMessage(null)
    setStorageFull(false)
    try {
      const res = await finalizeSale(db, {
        cart: activeCart,
        payments,
        staffId: sessionStaff.staffId,
      })
      if (!billId) {
        await posCartStore.getState().clearCart()
      }
      void navigate({ to: '/$tenant/pos/done/$saleId', params: { saleId: res.saleId } })
    } catch (err) {
      if (err instanceof FinalizeSaleError) {
        if (err.code === 'SHIFT_REQUIRED') {
          setErrorMessage(t('pos.pay.errorShiftRequired'))
        } else if (err.code === 'PREFIX_NOT_CONFIGURED') {
          setErrorMessage(t('pos.pay.errorPrefixMissing'))
        } else if (err.code === 'STORAGE_FULL') {
          setStorageFull(true)
          setErrorMessage(t('pos.pay.errorStorageFull'))
        } else {
          setErrorMessage(t('pos.pay.errorGeneric'))
        }
      } else {
        setErrorMessage(t('pos.pay.errorGeneric'))
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <PosWorkspaceShell
      tenantName={tenantName}
      tenantSlug={cleanSlug}
      outletLabel={outletLabel}
      staffName={staffName || sessionStaff?.staffId}
      shiftOpen={Boolean(openShift)}
      registerType={device?.register_type}
      activeNav={billId ? 'tables' : 'sell'}
      onLocaleChange={(next) => {
        if (db) void setMeta(db, 'locale', next)
      }}
      onSwitchStaff={() => {
        clearSession()
        void navigate({ to: '/$tenant/pos/login' })
      }}
    >
      {storageFull ? (
        <div className="mx-auto mt-4 flex w-full max-w-2xl flex-col gap-3 px-4">
          <ErrorCodeBlock code="STORAGE_FULL" refId="storage_full" local />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                if (!db) return
                void exportPending(db, {
                  logAudit: false,
                  staffId: sessionStaff?.staffId ?? null,
                }).then((exp) => {
                  triggerBlobDownload(exp.blob, exp.filename)
                })
              }}
            >
              {t('pos.queue.exportButton')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void navigate({ to: '/$tenant/pos/settings' })}
            >
              {t('pos.more.settingsTitle')}
            </Button>
          </div>
        </div>
      ) : null}
      {(unresolvedNames || taxUnavailable) && billId ? (
        <div className="mx-auto mt-6 flex w-full max-w-lg flex-col gap-3 rounded-lg border border-danger-line bg-danger-soft p-4 text-sm text-danger-ink">
          <p role="alert">
            {taxUnavailable
              ? t('pos.bill.taxUnavailable')
              : t('pos.pay.taxUnresolved', { names: unresolvedNames })}
          </p>
          <div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void navigate({ to: '/$tenant/pos/bill/$billId', params: { billId } })}
            >
              {t('pos.pay.backToCart')}
            </Button>
          </div>
        </div>
      ) : null}
      {billBlocked ? (
        <div className="mx-auto w-full max-w-2xl p-4">
          <StaleShiftNotice />
        </div>
      ) : null}
      {!billBlocked && !unresolvedNames && !taxUnavailable && billLoaded && activeCart ? (
        <PaymentScreen
          cart={activeCart}
          paymentMethods={paymentMethods}
          submitting={submitting}
          errorMessage={errorMessage}
          onBack={() => {
            if (billId) {
              void navigate({ to: '/$tenant/pos/bill/$billId', params: { billId } })
            } else {
              void navigate({ to: '/$tenant/pos/sell' })
            }
          }}
          onComplete={handleComplete}
        />
      ) : null}
    </PosWorkspaceShell>
  )
}
