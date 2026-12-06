import '@tanstack/react-start/server-only'
import { getSkuProductTypes } from '~/modules/catalog/public'
import type { TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'

/**
 * Rejects F&B menu SKUs on stock documents that bring stock in or move it (BR-CAT-045). The share lock on the
 * product rows keeps a concurrent Retail -> Menu type change from slipping in before this document commits.
 */
export async function assertNoMenuSkus(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<void> {
  if (skuIds.length === 0) return
  const types = await getSkuProductTypes(tx, tenantId, [...new Set(skuIds)], { lock: 'share' })
  for (const t of types.values()) {
    if (t.productType === 'MENU_FNB') {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.menuSkuNotStockable')
    }
  }
}
