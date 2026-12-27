import { useEffect, useState } from 'react'
import { listLocalBills, observeLocalBills } from '../data/bill.repo'
import { listBillSnapshots, observeBillSnapshots } from '../data/bill-snapshot.repo'
import { listActiveTables } from '../data/table.repo'
import type { SolvaDb } from '../db/solva-db'
import type { BillRecord, BillSnapshotRecord, FnbTableRecord } from '../db/types'
import { reportLoadFailure } from '~/pos/state/load-failure'

/** Tables of the outlet plus this device's bills and the other devices' snapshots, kept live. */
export function useTablesAndBills(db: SolvaDb | null | undefined, outletId: string | undefined) {
  const [tables, setTables] = useState<FnbTableRecord[]>([])
  const [localBills, setLocalBills] = useState<BillRecord[]>([])
  const [snapshots, setSnapshots] = useState<BillSnapshotRecord[]>([])
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    if (!db || !outletId) return
    let cancelled = false

    void Promise.all([listActiveTables(db, outletId), listLocalBills(db), listBillSnapshots(db)]).then(
      ([tbls, locals, snaps]) => {
        if (cancelled) return
        setTables(tbls)
        setLocalBills(locals)
        setSnapshots(snaps)
        setLoaded(true)
      },
    )
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })

    const subLocal = observeLocalBills(db).subscribe({
      error: reportLoadFailure,
      next: (rows) => {
        if (!cancelled) setLocalBills(rows)
      },
    })
    const subSnap = observeBillSnapshots(db).subscribe({
      error: reportLoadFailure,
      next: (rows) => {
        if (!cancelled) setSnapshots(rows)
      },
    })

    return () => {
      cancelled = true
      subLocal.unsubscribe()
      subSnap.unsubscribe()
    }
  }, [db, outletId])

  return { tables, localBills, snapshots, loaded }
}
