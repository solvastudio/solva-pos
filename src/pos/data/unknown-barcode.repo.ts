import { ReportUnknownBarcodesPayloadV1, SCHEMA_VERSION } from '~/lib/contracts'
import { barcodeKey, BARCODE_MAX_LENGTH } from '~/modules/catalog/shared'
import type { SolvaDb } from '../db/solva-db'
import type { UnknownBarcodeLocalRecord } from '../db/types'
import { getMeta, setMeta } from './meta.repo'
import { enqueueCommand } from './outbox.repo'

/** Distinct unknown barcodes kept on the device; newer keys beyond this are dropped. */
export const UNKNOWN_BARCODE_LOCAL_MAX = 200
/** Send as soon as this many barcodes wait (BR-CAT-031, proposed threshold). */
export const UNKNOWN_BARCODE_FLUSH_COUNT = 50
/** Otherwise send once per day (BR-CAT-031, proposed threshold). */
export const UNKNOWN_BARCODE_FLUSH_INTERVAL_MS = 24 * 60 * 60 * 1000

/**
 * Counts one scan of a barcode that is not in the local catalog. Never throws to the caller's
 * flow on purpose: callers still wrap it, because a failed note must not block a sale.
 */
export async function recordUnknownBarcode(
  db: SolvaDb,
  params: { barcode: string; outletId: string; nowIso: string },
): Promise<void> {
  const barcode = params.barcode.trim()
  if (barcode.length === 0 || barcode.length > BARCODE_MAX_LENGTH) return
  const key = barcodeKey(barcode)
  await db.transaction('rw', db.unknown_barcode_local, async () => {
    const existing = await db.unknown_barcode_local.get(key)
    if (existing) {
      await db.unknown_barcode_local.put({
        ...existing,
        barcode,
        count: existing.count + 1,
        last_seen_at: params.nowIso,
      })
      return
    }
    if ((await db.unknown_barcode_local.count()) >= UNKNOWN_BARCODE_LOCAL_MAX) return
    const row: UnknownBarcodeLocalRecord = {
      barcode_key: key,
      barcode,
      outlet_id: params.outletId,
      count: 1,
      first_seen_at: params.nowIso,
      last_seen_at: params.nowIso,
    }
    await db.unknown_barcode_local.add(row)
  })
}

/**
 * Moves waiting unknown barcodes into one `ReportUnknownBarcodes` outbox command when
 * 24 hours passed since the last report or at least 50 barcodes wait. The first call only
 * starts the 24-hour window. Returns true when a command was queued.
 */
export async function flushUnknownBarcodes(
  db: SolvaDb,
  params: { nowIso: string },
): Promise<boolean> {
  return db.transaction(
    'rw',
    [db.unknown_barcode_local, db.meta, db.outbox_command, db.local_counter],
    async (tx) => {
      const waiting = await db.unknown_barcode_local.count()
      if (waiting === 0) return false

      const last = await getMeta(tx, 'unknown_barcode_last_flush_at')
      if (last === null) {
        await setMeta(tx, 'unknown_barcode_last_flush_at', params.nowIso)
        if (waiting < UNKNOWN_BARCODE_FLUSH_COUNT) return false
      } else {
        const elapsed = Date.parse(params.nowIso) - Date.parse(last)
        const due =
          waiting >= UNKNOWN_BARCODE_FLUSH_COUNT || elapsed >= UNKNOWN_BARCODE_FLUSH_INTERVAL_MS
        if (!due) return false
      }

      const device = await getMeta(tx, 'device')
      if (!device) return false

      const rows = await db.unknown_barcode_local.toArray()
      const slice = rows.slice(0, UNKNOWN_BARCODE_LOCAL_MAX)
      const payload = ReportUnknownBarcodesPayloadV1.parse({
        entries: slice.map((r) => ({ barcode: r.barcode, count: r.count })),
      })
      await enqueueCommand(tx, {
        type: 'ReportUnknownBarcodes',
        payload,
        schemaVersion: SCHEMA_VERSION,
        registerId: device.register_id,
        dependencyKey: null,
        createdAtDevice: params.nowIso,
      })
      await db.unknown_barcode_local.bulkDelete(slice.map((r) => r.barcode_key))
      await setMeta(tx, 'unknown_barcode_last_flush_at', params.nowIso)
      return true
    },
  )
}
