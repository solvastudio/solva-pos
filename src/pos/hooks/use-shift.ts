import { useEffect, useState } from 'react'
import { observeOpenShiftForRegister } from '../data/shift.repo'
import type { SolvaDb } from '../db/solva-db'
import type { ShiftRecord } from '../db/types'

export interface UseShiftResult {
  openShift: ShiftRecord | null
  loading: boolean
}

/** Last known open shift per database and register, so a screen can show it on its first frame. */
const lastShift = new WeakMap<SolvaDb, Map<string, ShiftRecord | null>>()

function remember(db: SolvaDb, registerId: string, shift: ShiftRecord | null): void {
  let byRegister = lastShift.get(db)
  if (!byRegister) {
    byRegister = new Map()
    lastShift.set(db, byRegister)
  }
  byRegister.set(registerId, shift)
}

export function useShift(db: SolvaDb | null, registerId: string | null): UseShiftResult {
  const known = db && registerId ? lastShift.get(db)?.get(registerId) : undefined
  const [openShift, setOpenShift] = useState<ShiftRecord | null>(known ?? null)
  const [loading, setLoading] = useState<boolean>(known === undefined)

  useEffect(() => {
    if (!db || !registerId) {
      setOpenShift(null)
      setLoading(false)
      return
    }
    const cached = lastShift.get(db)?.get(registerId)
    if (cached !== undefined) setOpenShift(cached)
    setLoading(cached === undefined)
    const sub = observeOpenShiftForRegister(db, registerId).subscribe({
      next(shift) {
        const value = shift ?? null
        remember(db, registerId, value)
        setOpenShift(value)
        setLoading(false)
      },
      error() {
        setLoading(false)
      },
    })
    return () => sub.unsubscribe()
  }, [db, registerId])

  return { openShift, loading }
}
