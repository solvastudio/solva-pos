import { useEffect, useState } from 'react'
import { businessDate, type OutletTimezone } from '~/lib/kernel'
import { getMeta } from '../data/meta.repo'
import type { SolvaDb } from '../db/solva-db'
import type { OutletRecord, ShiftRecord } from '../db/types'
import { trustedNowMs } from '../session/device-state'
import { reportLoadFailure } from '../state/load-failure'

/** True when the outlet's business date has moved past the open shift's (BR-SHF-014). */
export async function isShiftStaleNow(
  db: SolvaDb,
  shift: Pick<ShiftRecord, 'business_date'>,
  outlet: Pick<OutletRecord, 'timezone' | 'day_cutoff_time'>,
  nowMs: number = Date.now(),
): Promise<boolean> {
  const clock = await getMeta(db, 'clock')
  const now = trustedNowMs({
    nowMs,
    clockOffsetMs: clock?.offset_ms ?? 0,
    maxSeenMs: clock ? Date.parse(clock.max_seen_time) || 0 : 0,
  })
  const today = businessDate(
    new Date(now).toISOString(),
    outlet.timezone as OutletTimezone,
    outlet.day_cutoff_time,
  )
  return shift.business_date < today
}

/** Re-checks every minute so an outlet's cut-off time is noticed while a screen stays open. */
export function useShiftStale(db: SolvaDb | null, shift: ShiftRecord | null, outlet: OutletRecord | null): boolean {
  const [stale, setStale] = useState(false)

  useEffect(() => {
    if (!db || !shift || !outlet) {
      setStale(false)
      return
    }
    let cancelled = false
    const check = () => {
      void isShiftStaleNow(db, shift, outlet)
        .then((value) => {
          if (!cancelled) setStale(value)
        })
        .catch(reportLoadFailure)
    }
    check()
    const id = setInterval(check, 60_000)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [db, shift, outlet])

  return stale
}
