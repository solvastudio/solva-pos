import { deriveValueCode, fitSkuCode, MAX_SKU_CODE_LENGTH } from './variants'

export interface SkuCodeRef {
  id: string
  skuCode: string
}

export type SkuCodeSkipReason = 'NO_OLD_PREFIX' | 'TOO_LONG'

export interface SkuCodeRenamePlan {
  rename: Array<{ id: string; from: string; to: string }>
  skipped: Array<{ id: string; skuCode: string; reason: SkuCodeSkipReason }>
}

/**
 * Bulk prefix rename for variant SKU codes (BR-CAT-024): a code equal to `oldPrefix`, or
 * starting with `oldPrefix` + '-', gets the new prefix (case-insensitive match). Codes
 * without the old prefix were edited by hand and are skipped. Results longer than the
 * SKU code limit are skipped too. Codes that would not change are left out of both lists.
 */
export function planSkuPrefixRename(
  oldPrefix: string,
  newPrefix: string,
  skus: readonly SkuCodeRef[],
): SkuCodeRenamePlan {
  const oldLower = oldPrefix.toLowerCase()
  const plan: SkuCodeRenamePlan = { rename: [], skipped: [] }
  for (const s of skus) {
    const lower = s.skuCode.toLowerCase()
    const matches = lower === oldLower || lower.startsWith(`${oldLower}-`)
    if (!matches) {
      plan.skipped.push({ id: s.id, skuCode: s.skuCode, reason: 'NO_OLD_PREFIX' })
      continue
    }
    const to = `${newPrefix}${s.skuCode.slice(oldPrefix.length)}`
    if (to === s.skuCode) continue
    if (to.length > MAX_SKU_CODE_LENGTH) {
      plan.skipped.push({ id: s.id, skuCode: s.skuCode, reason: 'TOO_LONG' })
      continue
    }
    plan.rename.push({ id: s.id, from: s.skuCode, to })
  }
  return plan
}

export interface VariantSkuForValueRename {
  id: string
  skuCode: string
  variantLabel: string | null
  /** The SKU's attribute values, one per attribute, in attribute order. */
  values: ReadonlyArray<{ id: string; value: string }>
}

export type AttributeValueRenameSkipReason = 'NOT_GENERATED' | 'CODE_CONFLICT'

export interface AttributeValueRenamePlan {
  /** Every SKU that uses the value: its new variant label (BR-CAT-030, always applied). */
  labels: Array<{ id: string; from: string | null; to: string }>
  /** SKU codes that can follow the new value (applied only when the owner agrees). */
  rename: Array<{ id: string; from: string; to: string }>
  skipped: Array<{ id: string; skuCode: string; reason: AttributeValueRenameSkipReason }>
}

/**
 * Plans an attribute value rename (BR-CAT-030). Labels of every SKU using the value are
 * rebuilt. A SKU code is renamed only when it still equals the generated code for its old
 * values; hand-edited and de-duplicated codes are skipped, and so are new codes that clash
 * (case-insensitively) with another SKU code of the same product.
 */
export function planAttributeValueRename(input: {
  productCode: string
  valueId: string
  newValue: string
  /** All live SKUs of the product (also those that do not use the value). */
  skus: readonly VariantSkuForValueRename[]
}): AttributeValueRenamePlan {
  const plan: AttributeValueRenamePlan = { labels: [], rename: [], skipped: [] }
  const usedLower = new Set(input.skus.map((s) => s.skuCode.toLowerCase()))

  for (const s of input.skus) {
    if (!s.values.some((v) => v.id === input.valueId)) continue
    const newValues = s.values.map((v) => (v.id === input.valueId ? input.newValue : v.value))

    const label = newValues.join(' / ')
    if (label !== s.variantLabel) {
      plan.labels.push({ id: s.id, from: s.variantLabel, to: label })
    }

    const oldCode = fitSkuCode(input.productCode, s.values.map((v) => deriveValueCode(v.value)))
    const newCode = fitSkuCode(input.productCode, newValues.map((v) => deriveValueCode(v)))
    if (s.skuCode !== oldCode) {
      if (newCode !== oldCode) {
        plan.skipped.push({ id: s.id, skuCode: s.skuCode, reason: 'NOT_GENERATED' })
      }
      continue
    }
    if (newCode === s.skuCode) continue
    if (usedLower.has(newCode.toLowerCase())) {
      plan.skipped.push({ id: s.id, skuCode: s.skuCode, reason: 'CODE_CONFLICT' })
      continue
    }
    usedLower.add(newCode.toLowerCase())
    plan.rename.push({ id: s.id, from: s.skuCode, to: newCode })
  }
  return plan
}
