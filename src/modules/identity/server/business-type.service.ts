import '@tanstack/react-start/server-only'
import type { TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { businessTypeAllowsFnb } from '../domain/business-type'
import { findTenantBusinessType } from './tenant.repo'

/**
 * Throws `FEATURE_DISABLED` when the tenant's business type does not use F&B features
 * (tables, waiter registers). Call it inside the transaction of the guarded operation.
 */
export async function assertTenantAllowsFnb(tx: TenantTx, tenantId: string): Promise<void> {
  const type = await findTenantBusinessType(tx, tenantId)
  if (type !== null && !businessTypeAllowsFnb(type)) {
    throw new AppError('FEATURE_DISABLED', 'F&B features are not used by this business type')
  }
}
