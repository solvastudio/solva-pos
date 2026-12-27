import { useEffect, useState } from 'react'
import { useTenantNavigate } from '~/hooks/use-tenant-navigate'
import { businessDate, type OutletTimezone } from '~/lib/kernel'
import { runtimeIdGenerator as payIdGen } from '~/lib/runtime-id'
import type { BootResult } from '~/pos/boot/boot'
import { getLocalBillWithItems, getBillOriginDate, listChildBillsByParent } from '~/pos/data/bill.repo'
import { getOutlet } from '~/pos/data/master.repo'
import type { OutletRecord, ShiftRecord } from '~/pos/db/types'
import { buildCartFromBill } from '~/pos/domain/bill-payment'
import { findUnresolvedBillItems } from '~/pos/domain/bill-tax'
import type { CartState } from '~/pos/domain/cart'
import { buildConfigSnapshot } from '~/pos/domain/config-snapshot'
import type { useBillTaxLookup } from '~/pos/hooks/use-bill-tax-lookup'
import { useShiftStale } from '~/pos/hooks/use-shift-stale'
import { reportLoadFailure } from '~/pos/state/load-failure'

type ReadyBoot = Extract<BootResult, { kind: 'READY' }>

/** Loads the bill being paid and turns it into a cart; says why it cannot be paid, when it cannot. */
export function useBillCart(params: {
  billId: string | undefined
  db: ReadyBoot['db'] | null
  device: ReadyBoot['device'] | null
  openShift: ShiftRecord | null
  taxLookup: ReturnType<typeof useBillTaxLookup>
}) {
  const { billId, db, device, openShift, taxLookup } = params
  const navigate = useTenantNavigate()
  const [billCart, setBillCart] = useState<CartState | null>(null)
  const [billLoaded, setBillLoaded] = useState(!billId)
  const [unresolvedNames, setUnresolvedNames] = useState<string | null>(null)
  const [taxUnavailable, setTaxUnavailable] = useState(false)
  const [billOrigin, setBillOrigin] = useState<{ outlet: OutletRecord; date: string } | null>(null)
  const stale = useShiftStale(db, openShift, billOrigin?.outlet ?? null)
  // A bill opened before the day changed may still be paid on the old shift (BR-SHF-014).
  const billBlocked =
    Boolean(billId) && stale && openShift !== null && billOrigin !== null && billOrigin.date > openShift.business_date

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

  return { billCart, billLoaded, unresolvedNames, taxUnavailable, billBlocked }
}
