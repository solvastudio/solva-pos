import '@tanstack/react-start/server-only'
import type { TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { barcodeKey } from '../../domain/barcode'
import { allocateFreeInternalBarcodes } from '../barcode.service'
import { listBarcodesBySkuUomIds } from '../sku-uom-barcode.repo'
import { countLiveSkuUoms } from '../sku-uom.repo'

/**
 * Reserves the internal barcodes of one import (BR-CAT-062), inside the commit transaction and before
 * writeMaster.
 */
export async function reserveImportBarcodes(
  tx: TenantTx,
  tenantId: string,
  params: {
    count: number
    /** Keys of the barcodes the file itself is about to insert. */
    reservedKeys: ReadonlySet<string>
  },
): Promise<string[]> {
  if (params.count === 0) return []
  const codes = await allocateFreeInternalBarcodes(tx, tenantId, params.count, params.reservedKeys)
  if (codes === null) throw new AppError('VALIDATION_FAILED', 'admin.catalog.barcodeGenerateFailed')
  return codes
}

/**
 * Rejects the import when a target unit was removed or gained a barcode after the preview. Call inside
 * writeMaster, before any write: its tenant lock keeps other master writers out until commit.
 */
export async function assertImportBarcodeTargets(
  tx: TenantTx,
  tenantId: string,
  existingSkuUomIds: readonly string[],
): Promise<void> {
  const live = await countLiveSkuUoms(tx, tenantId, existingSkuUomIds)
  const taken = await listBarcodesBySkuUomIds(tx, tenantId, existingSkuUomIds)
  if (live !== existingSkuUomIds.length || taken.length > 0) {
    throw new AppError('VALIDATION_FAILED', 'admin.import.dataChanged')
  }
}

/** A generated barcode is the only barcode of its unit, so it is the primary one. */
export function generatedBarcodeRow(id: string, skuUomId: string, code: string) {
  return { id, skuUomId, barcode: code, barcodeKey: barcodeKey(code), isPrimary: true, sortOrder: 0 }
}
