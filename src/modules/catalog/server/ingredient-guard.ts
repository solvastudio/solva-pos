import '@tanstack/react-start/server-only'
import type { TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { listActiveIngredientUsages } from './recipe.repo'

const MAX_NAMES = 5

/**
 * Rejects when any of the SKUs is still an ingredient of an active recipe or modifier option (BR-CAT-059).
 * Call before deactivating or removing SKUs.
 */
export async function assertSkusNotUsedAsIngredient(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<void> {
  if (skuIds.length === 0) return
  const usages = await listActiveIngredientUsages(tx, tenantId, skuIds)
  if (usages.length === 0) return
  const labels = [...new Set(usages.map((u) => u.label))]
  throw new AppError('VALIDATION_FAILED', 'admin.catalog.ingredientInUse', {
    params: {
      count: String(labels.length),
      names: labels.slice(0, MAX_NAMES).join(', '),
    },
  })
}
