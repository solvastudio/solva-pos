import { useEffect, useRef, useState } from 'react'
import { SyncIndicator } from '~/components/layout/SyncIndicator'
import { LeaveGuard } from '~/components/pos/LeaveGuard'
import { usePhoneLayout } from '~/hooks/use-layout'
import { useSyncState } from '~/pos/hooks/use-sync-state'
import { useReturnTo } from '~/hooks/use-return-to'
import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { ErrorCodeBlock } from '~/components/ui/ErrorCodeBlock'
import { useTenantNavigate } from '~/hooks/use-tenant-navigate'
import type { BootResult } from '~/pos/boot/boot'
import { InactiveUnitNotice } from '~/components/pos/shift/InactiveUnitNotice'
import { StaleShiftNotice } from '~/components/pos/shift/StaleShiftNotice'
import { isShiftRestricted } from '~/pos/domain/unit-status'
import { useUnitInactive } from '~/pos/hooks/use-unit-inactive'
import { listActivePaymentMethods } from '~/pos/data/master.repo'
import type { PaymentMethodRecord } from '~/pos/db/types'
import type { DetailedPaymentEntry } from '~/pos/domain/build-finalize-payload'
import { useBillTaxLookup } from '~/pos/hooks/use-bill-tax-lookup'
import { useCart } from '~/pos/hooks/use-cart'
import { useShift } from '~/pos/hooks/use-shift'
import { exportPending, triggerBlobDownload } from '~/pos/maintenance/export-pending'
import { getSessionState } from '~/pos/session/session'
import { posCartStore } from '~/pos/state/cart-store'
import { finalizeSale, FinalizeSaleError } from '~/pos/usecases/sales/finalize-sale'
import { PaymentScreen } from './PaymentScreen'
import { useBillCart } from './use-bill-cart'
import { reportLoadFailure } from '~/pos/state/load-failure'

export interface PayRouteScreenProps {
  tenant: string
  billId?: string
  bootResult: BootResult
}

function PayHeaderSync() {
  const { indicator } = useSyncState()
  return <SyncIndicator indicator={indicator} compact />
}

export function PayRouteScreen({ tenant, billId, bootResult }: PayRouteScreenProps) {
  const { t } = useTranslation()
  const navigate = useTenantNavigate()
  const returnTo = useReturnTo(tenant)
  const phone = usePhoneLayout()
  // Set once the sale is finalized: clearing the cart must not count as "arrived with an empty cart".
  const finalizedRef = useRef(false)
  const sessionStaff = getSessionState().staff

  const db = bootResult.kind === 'READY' ? bootResult.db : null
  const device = bootResult.kind === 'READY' ? bootResult.device : null

  const retailCart = useCart((s) => s.cart)
  const { openShift } = useShift(db, device?.register_id ?? null)
  const taxLookup = useBillTaxLookup(db, device?.outlet_id ?? null)
  const { billCart, billLoaded, unresolvedNames, taxUnavailable, billBlocked } = useBillCart({
    billId,
    db,
    device,
    openShift,
    taxLookup,
  })
  const unitInactive = useUnitInactive(db, device)
  const directBlocked = !billId && isShiftRestricted(openShift, unitInactive)

  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodRecord[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [paymentsEntered, setPaymentsEntered] = useState(false)
  const [storageFull, setStorageFull] = useState(false)

  useEffect(() => {
    if (device?.register_type === 'WAITER') {
      void navigate({ to: '/$tenant/pos/tables', replace: true })
    }
  }, [device?.register_type, navigate])

  const activeCart = billId ? billCart : retailCart

  useEffect(() => {
    if (!billId && retailCart.lines.length === 0 && !finalizedRef.current) {
      void navigate({ to: '/$tenant/pos/sell', replace: true })
    }
  }, [billId, navigate, retailCart.lines.length])

  useEffect(() => {
    if (!db || !device || !sessionStaff) return
    let cancelled = false
    void listActivePaymentMethods(db)
      .then((methods) => {
        if (cancelled) return
        setPaymentMethods(methods)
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
      finalizedRef.current = true
      if (!billId) {
        await posCartStore.getState().clearCart()
      }
      void navigate({
        to: '/$tenant/pos/done/$saleId',
        params: { saleId: res.saleId },
        replace: true,
        ignoreBlocker: true,
      })
    } catch (err) {
      if (err instanceof FinalizeSaleError) {
        if (err.code === 'SHIFT_REQUIRED') {
          setErrorMessage(t('pos.pay.errorShiftRequired'))
        } else if (err.code === 'SHIFT_RESTRICTED') {
          setErrorMessage(t('pos.shift.restrictedSale'))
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

  function goBack() {
    if (billId) {
      returnTo(`/pos/bill/${billId}`)
    } else {
      returnTo('/pos/sell')
    }
  }

  return (
    <>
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
              onClick={goBack}
            >
              {t('pos.pay.backToCart')}
            </Button>
          </div>
        </div>
      ) : null}
      {billBlocked ? (
        <div className="mx-auto flex w-full max-w-2xl flex-col items-start gap-3 p-4">
          {/* On phones this screen has no top bar or bottom nav, so it carries its own way out. */}
          <Button type="button" variant="secondary" size="md" onClick={goBack}>
            {t('pos.pay.backToCart')}
          </Button>
          <StaleShiftNotice />
        </div>
      ) : null}
      {directBlocked ? (
        <div className="mx-auto flex w-full max-w-2xl flex-col items-start gap-3 p-4">
          <Button type="button" variant="secondary" size="md" onClick={goBack}>
            {t('pos.pay.backToCart')}
          </Button>
          <InactiveUnitNotice textKey="pos.shift.restrictedNotice" />
        </div>
      ) : null}
      {!billBlocked && !directBlocked && !unresolvedNames && !taxUnavailable && billLoaded && activeCart ? (
        <PaymentScreen
          cart={activeCart}
          paymentMethods={paymentMethods}
          submitting={submitting}
          errorMessage={errorMessage}
          headerAside={phone ? <PayHeaderSync /> : undefined}
          onDirtyChange={setPaymentsEntered}
          onBack={goBack}
          onComplete={handleComplete}
        />
      ) : null}
      <LeaveGuard when={paymentsEntered} body={t('pos.leave.bodyPay')} />
    </>
  )
}
