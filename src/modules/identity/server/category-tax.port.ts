import '@tanstack/react-start/server-only'
import type { TenantTx } from '~/server/db'

/** Names of active categories that have no effective tax; filled by the catalog module through composition. */
export interface CategoryTaxPort {
  listUntaxedCategoryNames(tx: TenantTx, tenantId: string): Promise<string[]>
}

let port: CategoryTaxPort | null = null

export function registerCategoryTaxPort(next: CategoryTaxPort): void {
  port = next
}

export function __clearCategoryTaxPortForTests(): void {
  port = null
}

/** Throws when the port was never registered (a composition bug), so activation cannot silently skip the check. */
export async function listUntaxedCategoryNames(tx: TenantTx, tenantId: string): Promise<string[]> {
  if (!port) throw new Error('CategoryTaxPort is not registered')
  return port.listUntaxedCategoryNames(tx, tenantId)
}
