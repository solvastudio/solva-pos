import { deriveVariantSkuCode, variantLabelSegments } from '../../domain/product-code'
import type { ErrorCollector, ValidatedCatalogCsvRow } from './catalog-csv'

/** Placeholder product codes start with a character the code format forbids, so they never match real codes. */
export const AUTO_CODE_PLACEHOLDER_PREFIX = '~auto-'

export function isAutoCodePlaceholder(code: string): boolean {
  return code.startsWith(AUTO_CODE_PLACEHOLDER_PREFIX)
}

/** Rows without a product code that share one product name (BR-CAT-051 item 4). */
export interface AutoCodeGroup {
  placeholder: string
  /** Product name as typed on the first row of the group. */
  name: string
  /** Trimmed, lowercased name used for grouping and for the existing-name check. */
  nameKey: string
  firstRow: number
  rowNumbers: number[]
}

/** How a new SKU of an auto-coded product gets its final code once the product code is known. */
export interface AutoCodeSkuRule {
  skuId: string
  /** `product` = the SKU code equals the product code; `variant` = derived from the variant label. */
  kind: 'product' | 'variant'
  variantLabel: string | null
}

/** Auto-coded product held in the import plan; its code is assigned at commit. */
export interface AutoCodePlanGroup {
  placeholder: string
  productId: string
  name: string
  prefix: string
  firstRow: number
  skuRules: AutoCodeSkuRule[]
}

/**
 * Fills in the codes that can be known at preview time (BR-CAT-051):
 * - rows without a product code join a group per product name and get a placeholder code;
 * - a variant row without `sku_code` under an explicit product code gets its derived SKU code;
 * - two derived variant codes of one group that collide are reported as `DUPLICATE_SKU_CODE`.
 * Returns new row objects; the input rows are not modified.
 */
export function resolveRowCodes(
  rows: readonly ValidatedCatalogCsvRow[],
  col: ErrorCollector,
): { rows: ValidatedCatalogCsvRow[]; groups: AutoCodeGroup[] } {
  const groups: AutoCodeGroup[] = []
  const groupByNameKey = new Map<string, AutoCodeGroup>()

  const resolved = rows.map((row): ValidatedCatalogCsvRow => {
    if (row.autoProductCode) {
      const nameKey = row.productName.trim().toLowerCase()
      let group = groupByNameKey.get(nameKey)
      if (!group) {
        group = {
          placeholder: `${AUTO_CODE_PLACEHOLDER_PREFIX}${groups.length + 1}`,
          name: row.productName,
          nameKey,
          firstRow: row.rowNumber,
          rowNumbers: [],
        }
        groupByNameKey.set(nameKey, group)
        groups.push(group)
      }
      group.rowNumbers.push(row.rowNumber)
      let skuCode = row.skuCode
      if (row.skuDerived) {
        skuCode =
          row.variantLabel === null ? group.placeholder : `${group.placeholder}#${row.rowNumber}`
      }
      return { ...row, productCode: group.placeholder, skuCode }
    }
    if (row.skuDerived && row.variantLabel !== null) {
      return { ...row, skuCode: deriveVariantSkuCode(row.productCode, row.variantLabel) }
    }
    return row
  })

  // Derived variant codes of one auto-coded product are known by their segments alone.
  const firstRowByKey = new Map<string, number>()
  const flaggedFirstRows = new Set<number>()
  for (const row of resolved) {
    if (!row.autoProductCode || !row.skuDerived || row.variantLabel === null) continue
    const key = `${row.productCode}|${variantLabelSegments(row.variantLabel).join('-').toLowerCase()}`
    const firstRow = firstRowByKey.get(key)
    if (firstRow === undefined) {
      firstRowByKey.set(key, row.rowNumber)
      continue
    }
    if (!flaggedFirstRows.has(firstRow)) {
      flaggedFirstRows.add(firstRow)
      col.push(firstRow, 'sku_code', 'DUPLICATE_SKU_CODE', 'import.error.duplicateSkuCode')
    }
    col.push(row.rowNumber, 'sku_code', 'DUPLICATE_SKU_CODE', 'import.error.duplicateSkuCode')
  }

  return { rows: resolved, groups }
}

interface CodedPlanFields {
  productsToWrite: Array<{ id: string; code: string }>
  skusToWrite: Array<{ id: string; skuCode: string }>
  autoCodeGroups: AutoCodePlanGroup[]
}

/**
 * Returns a copy of the plan in which every auto-coded product and its auto-coded SKUs carry their final codes.
 * `codeByPlaceholder` maps each group's placeholder to the assigned product code. The input plan is not modified.
 */
export function applyAutoCodes<P extends CodedPlanFields>(
  plan: P,
  codeByPlaceholder: ReadonlyMap<string, string>,
): P {
  if (plan.autoCodeGroups.length === 0) return plan
  const productCodeById = new Map<string, string>()
  const skuCodeById = new Map<string, string>()
  for (const group of plan.autoCodeGroups) {
    const code = codeByPlaceholder.get(group.placeholder)
    if (code === undefined) {
      throw new Error(`Missing automatic code for ${group.placeholder}`)
    }
    productCodeById.set(group.productId, code)
    for (const rule of group.skuRules) {
      skuCodeById.set(
        rule.skuId,
        rule.kind === 'product' ? code : deriveVariantSkuCode(code, rule.variantLabel ?? ''),
      )
    }
  }
  return {
    ...plan,
    productsToWrite: plan.productsToWrite.map((p) =>
      productCodeById.has(p.id) ? { ...p, code: productCodeById.get(p.id)! } : p,
    ),
    skusToWrite: plan.skusToWrite.map((s) =>
      skuCodeById.has(s.id) ? { ...s, skuCode: skuCodeById.get(s.id)! } : s,
    ),
  }
}
