import '@tanstack/react-start/server-only'
import { withTenantReadOnly, type TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { parseOrThrow } from '~/server/parse-or-throw'
import {
  PRODUCT_CODE_MAX_NUMBER,
  PRODUCT_CODE_SUGGESTION_WINDOW,
  deriveProductCodePrefix,
  findProductsByNameSchema,
  formatProductCode,
  suggestProductCodeSchema,
  type ProductCodeSuggestion,
  type ProductNameMatches,
} from '../shared'
import { requireCatalogPermission, type CatalogActor } from './auth'
import { getProductCodeSequence } from './product-code-sequence.repo'
import { listProductsByCodes, listProductsByNames } from './product.repo'
import { listSkusByCodes } from './variant.repo'

/** Lowercase codes already held by an active product or an active SKU (BR-CAT-049 item 2). */
async function findTakenCodes(
  tx: TenantTx,
  tenantId: string,
  codes: readonly string[],
): Promise<Set<string>> {
  const products = await listProductsByCodes(tx, tenantId, codes)
  const skus = await listSkusByCodes(tx, tenantId, codes)
  return new Set([
    ...products.map((p) => p.code.toLowerCase()),
    ...skus.map((s) => s.skuCode.toLowerCase()),
  ])
}

/** Next `PREFIX-NNNN` after the counter that no active product or SKU uses. Read-only: it never moves the counter. */
async function findNextFreeProductCode(tx: TenantTx, tenantId: string, prefix: string): Promise<string> {
  let start = (await getProductCodeSequence(tx, tenantId, prefix)) + 1
  while (start <= PRODUCT_CODE_MAX_NUMBER) {
    const window = Array.from({ length: PRODUCT_CODE_SUGGESTION_WINDOW }, (_, i) =>
      formatProductCode(prefix, start + i),
    )
    const taken = await findTakenCodes(tx, tenantId, window)
    const free = window.find((code) => !taken.has(code.toLowerCase()))
    if (free) return free
    start += PRODUCT_CODE_SUGGESTION_WINDOW
  }
  throw new AppError('VALIDATION_FAILED', 'admin.catalog.codeSequenceExhausted')
}

/** Suggested code for a new product: derived prefix plus the next free number (BR-CAT-049). */
export async function suggestProductCode(
  actor: CatalogActor,
  rawInput: unknown,
): Promise<ProductCodeSuggestion> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(suggestProductCodeSchema, rawInput, 'Invalid suggestion input')
  const prefix = deriveProductCodePrefix(parsed.name)
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    return { code: await findNextFreeProductCode(tx, actor.tenantId, prefix) }
  })
}

/** Soft duplicate-name check for the product form (BR-CAT-050). */
export async function findProductsByName(
  actor: CatalogActor,
  rawInput: unknown,
): Promise<ProductNameMatches> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(findProductsByNameSchema, rawInput, 'Invalid name input')
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const rows = (await listProductsByNames(tx, actor.tenantId, [parsed.name]))
      .filter((p) => p.id !== parsed.excludeProductId)
      .sort((a, b) => a.code.localeCompare(b.code))
    return { total: rows.length, firstCode: rows[0]?.code ?? null }
  })
}
