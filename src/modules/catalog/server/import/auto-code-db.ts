import '@tanstack/react-start/server-only'
import { withTenantReadOnly, type TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import {
  PRODUCT_CODE_MAX_NUMBER,
  deriveVariantSkuCode,
  formatProductCode,
} from '../../domain/product-code'
import type { CatalogActor } from '../auth'
import { getProductCodeSequences, raiseProductCodeSequence } from '../product-code-sequence.repo'
import { listProductCodesByPrefixes, listProductsByNames } from '../product.repo'
import { listSkuCodesByPrefixes } from '../variant.repo'
import type { AutoCodePlanGroup } from './catalog-auto-code'
import { IMPORT_TX_OPTIONS } from './tx-options'

/** Lowercased, trimmed names (of the given ones) already used by a product that is not deleted, active or not. */
export async function findProductNamesTaken(
  actor: CatalogActor,
  names: readonly string[],
): Promise<Set<string>> {
  if (names.length === 0) return new Set()
  const rows = await withTenantReadOnly(
    actor.tenantId,
    (tx) => listProductsByNames(tx, actor.tenantId, names),
    IMPORT_TX_OPTIONS,
  )
  return new Set(rows.map((p) => p.name.trim().toLowerCase()))
}

export interface AutoCodeAssignment {
  placeholder: string
  name: string
  code: string
}

/**
 * Assigns a final product code to every auto-coded group, in order of the group's first CSV row (BR-CAT-051 item 5).
 * Runs inside the commit transaction: counters are raised there, so a rollback leaves them untouched.
 * `alsoTaken` holds the lowercase product and SKU codes that this import creates with explicit codes.
 * Used codes and counters are read once per prefix set, not once per product, so a 50,000-row file stays cheap.
 */
export async function assignAutoCodes(
  tx: TenantTx,
  tenantId: string,
  groups: readonly AutoCodePlanGroup[],
  alsoTaken: ReadonlySet<string>,
): Promise<AutoCodeAssignment[]> {
  if (groups.length === 0) return []
  const prefixes = Array.from(new Set(groups.map((g) => g.prefix)))
  const taken = new Set(alsoTaken)
  for (const code of await listProductCodesByPrefixes(tx, tenantId, prefixes)) taken.add(code.toLowerCase())
  for (const code of await listSkuCodesByPrefixes(tx, tenantId, prefixes)) taken.add(code.toLowerCase())
  const counters = await getProductCodeSequences(tx, tenantId, prefixes)

  const nextNumber = new Map(prefixes.map((p) => [p, (counters.get(p) ?? 0) + 1]))
  const highest = new Map<string, number>()
  const assignments: AutoCodeAssignment[] = []
  for (const group of [...groups].sort((a, b) => a.firstRow - b.firstRow)) {
    let n = nextNumber.get(group.prefix)!
    for (;;) {
      if (n > PRODUCT_CODE_MAX_NUMBER) {
        throw new AppError('VALIDATION_FAILED', 'admin.catalog.codeSequenceExhausted')
      }
      const code = formatProductCode(group.prefix, n)
      // A derived variant SKU code that another product already uses rules the number out too.
      const derived = group.skuRules
        .filter((r) => r.kind === 'variant')
        .map((r) => deriveVariantSkuCode(code, r.variantLabel ?? ''))
      if (taken.has(code.toLowerCase()) || derived.some((d) => taken.has(d.toLowerCase()))) {
        n += 1
        continue
      }
      taken.add(code.toLowerCase())
      for (const d of derived) taken.add(d.toLowerCase())
      assignments.push({ placeholder: group.placeholder, name: group.name, code })
      highest.set(group.prefix, n)
      nextNumber.set(group.prefix, n + 1)
      break
    }
  }
  for (const [prefix, n] of highest) await raiseProductCodeSequence(tx, tenantId, prefix, n)
  return assignments
}
