import '@tanstack/react-start/server-only'
import { barcodeKey } from '../../domain/barcode'

export interface ExistingBarcodeForPlan {
  id: string
  barcode: string
  barcodeKey: string
  isPrimary: boolean
  sortOrder: number
}

export interface BarcodeReplacePlan {
  /** New rows to insert, in CSV order. */
  toAdd: Array<{ barcode: string; barcodeKey: string; isPrimary: boolean; sortOrder: number }>
  /** Existing rows not listed in the CSV (tombstoned on commit). */
  toRemove: ExistingBarcodeForPlan[]
  /** Existing row that must become primary, or null when nothing changes. */
  primaryOn: string | null
  /** Existing kept rows that must stop being primary. */
  primaryOff: string[]
  /** Existing kept rows whose primary flag does not change. */
  unchanged: number
}

/**
 * Replace semantics for the CSV `barcode` column (BR-CAT-035): the wanted list becomes the
 * full active list of the base (SKU, UOM); the first wanted barcode is the primary one.
 * Existing rows are matched by barcodeKey and keep their stored spelling and sort order.
 * `wanted` must be non-empty and already de-duplicated by barcodeKey.
 */
export function planBarcodeReplace(
  existing: readonly ExistingBarcodeForPlan[],
  wanted: readonly string[],
): BarcodeReplacePlan {
  const wantedKeys = wanted.map((b) => barcodeKey(b))
  const wantedKeySet = new Set(wantedKeys)
  const primaryKey = wantedKeys[0]
  const existingByKey = new Map(existing.map((e) => [e.barcodeKey, e]))

  const toRemove = existing.filter((e) => !wantedKeySet.has(e.barcodeKey))

  let nextSort = existing.reduce((max, e) => Math.max(max, e.sortOrder), -1)
  const toAdd: BarcodeReplacePlan['toAdd'] = []
  for (let i = 0; i < wanted.length; i += 1) {
    const key = wantedKeys[i]!
    if (existingByKey.has(key)) continue
    nextSort += 1
    toAdd.push({
      barcode: wanted[i]!.trim(),
      barcodeKey: key,
      isPrimary: key === primaryKey,
      sortOrder: nextSort,
    })
  }

  const primaryExisting = primaryKey === undefined ? undefined : existingByKey.get(primaryKey)
  const primaryOn = primaryExisting && !primaryExisting.isPrimary ? primaryExisting.id : null
  const primaryOff = existing
    .filter((e) => e.isPrimary && e.barcodeKey !== primaryKey && wantedKeySet.has(e.barcodeKey))
    .map((e) => e.id)

  const keptCount = existing.length - toRemove.length
  const unchanged = keptCount - (primaryOn === null ? 0 : 1) - primaryOff.length

  return { toAdd, toRemove, primaryOn, primaryOff, unchanged }
}
