import '@tanstack/react-start/server-only'
import { parseCommandPayload, type ReportUnknownBarcodesPayloadV1 } from '~/lib/contracts'
import type { CommandContext, CommandHandler } from '~/modules/sync/public'
import type { TenantTx } from '~/server/db'
import { barcodeKey } from '../domain/barcode'
import { catalogIdGen } from './auth'
import { listActiveBarcodesByKeys } from './sku-uom-barcode.repo'
import { upsertUnknownBarcodeReports, type UnknownBarcodeReport } from './unknown-barcode.repo'

/**
 * Handles `ReportUnknownBarcodes` (BR-CAT-031): always accepted. Duplicate keys are merged,
 * barcodes that are registered by now are ignored, the rest are upserted per outlet with
 * server time (device clocks are not trusted, BR-TIM-005).
 */
export const reportUnknownBarcodesCommandHandler: CommandHandler<ReportUnknownBarcodesPayloadV1, TenantTx> = {
  type: 'ReportUnknownBarcodes',

  parse(payload: unknown, schemaVersion: number): ReportUnknownBarcodesPayloadV1 {
    return parseCommandPayload(
      'ReportUnknownBarcodes',
      schemaVersion,
      payload,
    ) as ReportUnknownBarcodesPayloadV1
  },

  async handle(
    tx: TenantTx,
    ctx: CommandContext,
    payload: ReportUnknownBarcodesPayloadV1,
  ): Promise<Record<string, unknown>> {
    const byKey = new Map<string, UnknownBarcodeReport>()
    for (const e of payload.entries) {
      const key = barcodeKey(e.barcode)
      // A whitespace-only barcode has no key; skip it instead of rejecting the command.
      if (key.length === 0) continue
      const prev = byKey.get(key)
      byKey.set(key, {
        barcode: e.barcode.trim(),
        barcodeKey: key,
        count: (prev?.count ?? 0) + e.count,
      })
    }

    const registered = await listActiveBarcodesByKeys(tx, ctx.device.tenantId, [...byKey.keys()])
    for (const r of registered) byKey.delete(r.barcodeKey)

    const recorded = await upsertUnknownBarcodeReports(tx, {
      tenantId: ctx.device.tenantId,
      outletId: ctx.device.outletId,
      reports: [...byKey.values()],
      nowIso: ctx.receivedAtIso,
      newId: () => catalogIdGen.newId(),
    })

    return { recorded, ignored: registered.length }
  },
}
