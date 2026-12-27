import { useEffect, useState } from 'react'
import { businessDate, type OutletTimezone } from '~/lib/kernel'
import { useSellCatalog } from '~/components/pos/sell/use-sell-catalog'
import type { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import {
  getLocalBillWithItems,
  observeChildBillsByParent,
  observeLocalBillWithItems,
  type LocalBillWithItems,
} from '~/pos/data/bill.repo'
import { getBillSnapshotById, observeBillSnapshots } from '~/pos/data/bill-snapshot.repo'
import {
  getOutlet,
  getRoleForUserAtOutlet,
  listRegisters,
} from '~/pos/data/master.repo'
import { countPendingBillOutbox, listActiveTables } from '~/pos/data/table.repo'
import type {
  BillRecord,
  BillSnapshotRecord,
  CashMasterRecord,
  FnbTableRecord,
} from '~/pos/db/types'
import { buildConfigSnapshot } from '~/pos/domain/config-snapshot'
import { useCatalogRevision } from '~/pos/hooks/use-catalog-revision'
import { reportLoadFailure } from '~/pos/state/load-failure'

type PosShell = ReturnType<typeof usePosShellActions>

export function useBillDetailData(params: {
  billId: string
  db: PosShell['db']
  device: PosShell['device']
  sessionStaff: PosShell['sessionStaff']
  pendingQueueCount: number
}) {
  const { billId, db, device, sessionStaff, pendingQueueCount } = params
  const catalogRevision = useCatalogRevision(db, device?.outlet_id ?? null)

  const [localBill, setLocalBill] = useState<LocalBillWithItems | null>(null)
  const [snapshotBill, setSnapshotBill] = useState<BillSnapshotRecord | null>(null)
  const [parentLocalBill, setParentLocalBill] = useState<LocalBillWithItems | null>(null)
  const [siblingBills, setSiblingBills] = useState<BillRecord[]>([])
  const [loaded, setLoaded] = useState(false)

  const [tables, setTables] = useState<FnbTableRecord[]>([])
  const [registers, setRegisters] = useState<CashMasterRecord[]>([])
  const { catalog, loadFailed: catalogFailed, loading: catalogLoading } = useSellCatalog(db, device?.outlet_id ?? null)
  const [roleLimitPct, setRoleLimitPct] = useState('0')
  const [configState, setConfigState] = useState<Awaited<ReturnType<typeof buildConfigSnapshot>> | null>(
    null,
  )
  const [pendingOutboxCount, setPendingOutboxCount] = useState(0)

  useEffect(() => {
    if (!db || !device || !sessionStaff) return
    let cancelled = false

    void Promise.all([
      getLocalBillWithItems(db, billId),
      getBillSnapshotById(db, billId),
      getOutlet(db, device.outlet_id),
      listActiveTables(db, device.outlet_id),
      listRegisters(db, device.outlet_id),
      getRoleForUserAtOutlet(db, sessionStaff.staffId, device.outlet_id),
      countPendingBillOutbox(db, billId),
    ]).then(
      async ([
        local,
        snap,
        outlet,
        tbls,
        regs,
        role,
        pendingCnt,
      ]) => {
        if (cancelled) return
        setLocalBill(local)
        setSnapshotBill(snap)
        setTables(tbls)
        setRegisters(regs)
        setRoleLimitPct(role?.discount_limit_pct !== undefined ? String(role.discount_limit_pct) : '0')
        setPendingOutboxCount(pendingCnt)

        if (outlet) {
          const bDate = businessDate(
            new Date().toISOString(),
            outlet.timezone as OutletTimezone,
            outlet.day_cutoff_time.slice(0, 5),
          )
          const cfg = await buildConfigSnapshot(db, { outletId: outlet.id, businessDate: bDate })
          if (!cancelled) setConfigState(cfg)
        }

        setLoaded(true)
      },
    )
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })

    const subLocal = observeLocalBillWithItems(db, billId).subscribe({
      error: reportLoadFailure,
      next: (val) => {
        if (!cancelled) setLocalBill(val)
      },
    })
    const subSnap = observeBillSnapshots(db).subscribe({
      error: reportLoadFailure,
      next: (rows) => {
        if (!cancelled) setSnapshotBill(rows.find((r) => r.bill_id === billId) ?? null)
      },
    })

    return () => {
      cancelled = true
      subLocal.unsubscribe()
      subSnap.unsubscribe()
    }
    // catalogRevision: load products and prices again after a sync pull rebuilt the catalog.
  }, [billId, db, device, sessionStaff, catalogRevision])

  useEffect(() => {
    if (!db) return
    void countPendingBillOutbox(db, billId).then(setPendingOutboxCount)
  }, [db, billId, pendingQueueCount, localBill?.bill.last_event_seq])

  const familyParentId =
    localBill?.bill.parent_bill_id ??
    (localBill?.bill.status === 'SPLIT' ? localBill.bill.id : null)

  useEffect(() => {
    if (!db || !familyParentId) {
      setParentLocalBill(null)
      setSiblingBills([])
      return
    }
    let cancelled = false
    if (localBill?.bill.parent_bill_id) {
      void getLocalBillWithItems(db, localBill.bill.parent_bill_id).then((pb) => {
        if (!cancelled) setParentLocalBill(pb)
      })
        .catch((err: unknown) => {
          if (!cancelled) reportLoadFailure(err)
        })
    } else {
      setParentLocalBill(null)
    }
    const subSib = observeChildBillsByParent(db, familyParentId).subscribe({
      error: reportLoadFailure,
      next: (rows) => {
        if (!cancelled) setSiblingBills(rows)
      },
    })
    return () => {
      cancelled = true
      subSib.unsubscribe()
    }
  }, [db, familyParentId, localBill?.bill.parent_bill_id])

  useEffect(() => {
    if (catalogFailed) reportLoadFailure(new Error('Bill catalog load failed'))
  }, [catalogFailed])

  return {
    localBill,
    snapshotBill,
    parentLocalBill,
    siblingBills,
    loaded: loaded && !catalogLoading,
    tables,
    registers,
    ...catalog,
    roleLimitPct,
    configState,
    pendingOutboxCount,
  }
}
