import { useLiveQuery } from 'dexie-react-hooks'
import { isUnitInactive } from '../data/master.repo'
import type { SolvaDb } from '../db/solva-db'

/** Follows the synced master data, so the screen changes as soon as a pull applies a new status. */
export function useUnitInactive(
  db: SolvaDb | null,
  device: { outlet_id: string; register_id: string } | null,
): boolean {
  const value = useLiveQuery(
    () => (db && device ? isUnitInactive(db, device) : false),
    [db, device?.outlet_id, device?.register_id],
  )
  return value ?? false
}
