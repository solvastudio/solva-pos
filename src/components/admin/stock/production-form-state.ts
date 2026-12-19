import { cmpQty, D, formatQtyText, normalizeQty, parseQty, type LocaleId } from '~/lib/kernel'
import { scaleBomQty } from '~/modules/inventory/shared'
import type { ProductionDetailView } from './stock-doc-types'

export const PRODUCTION_MAX_LINES = 100

export interface ProductionFormLine {
  key: string
  skuId: string
  skuCode: string
  productName: string
  baseUomCode: string
  qty: string
  /** Quantity the recipe prescribes for the standard yield; null for manual lines. */
  bomQty: string | null
  /** True once the user typed the quantity; such a line is never rescaled. */
  edited: boolean
}

export interface ProductionFormState {
  id: string | null
  outletId: string
  bomId: string | null
  outputSkuId: string
  outputSkuCode: string
  outputName: string
  outputUomCode: string
  outputQty: string
  stdYieldQty: string | null
  note: string
  lines: ProductionFormLine[]
}

export interface BomApplyInput {
  readonly id: string
  readonly outputSkuId: string
  readonly outputSkuCode: string
  readonly outputName: string
  readonly baseUomCode: string
  readonly stdYieldQty: string
  readonly items: readonly {
    readonly ingredientSkuId: string
    readonly skuCode: string
    readonly productName: string
    readonly baseUomCode: string
    readonly qty: string
  }[]
}

let keySeq = 0
function nextKey(): string {
  keySeq += 1
  return `prod-line-${keySeq}`
}

function tryPositiveQty(raw: string | null | undefined) {
  if (!raw || raw.trim() === '') return null
  try {
    const q = parseQty(raw.trim())
    return cmpQty(q, parseQty('0')) > 0 ? q : null
  } catch {
    return null
  }
}

export function emptyProductionForm(): ProductionFormState {
  return {
    id: null,
    outletId: '',
    bomId: null,
    outputSkuId: '',
    outputSkuCode: '',
    outputName: '',
    outputUomCode: '',
    outputQty: '',
    stdYieldQty: null,
    note: '',
    lines: [],
  }
}

export function applyBom(state: ProductionFormState, bom: BomApplyInput): ProductionFormState {
  return {
    ...state,
    bomId: bom.id,
    outputSkuId: bom.outputSkuId,
    outputSkuCode: bom.outputSkuCode,
    outputName: bom.outputName,
    outputUomCode: bom.baseUomCode,
    stdYieldQty: bom.stdYieldQty,
    outputQty: bom.stdYieldQty,
    lines: bom.items.map((item) => ({
      key: nextKey(),
      skuId: item.ingredientSkuId,
      skuCode: item.skuCode,
      productName: item.productName,
      baseUomCode: item.baseUomCode,
      qty: item.qty,
      bomQty: item.qty,
      edited: false,
    })),
  }
}

export function clearBom(state: ProductionFormState): ProductionFormState {
  return {
    ...state,
    bomId: null,
    stdYieldQty: null,
    lines: state.lines.map((l) => ({ ...l, bomQty: null })),
  }
}

export function setOutputQty(state: ProductionFormState, raw: string): ProductionFormState {
  const stdYield = state.bomId ? tryPositiveQty(state.stdYieldQty) : null
  const outQty = tryPositiveQty(raw)
  if (!stdYield || !outQty) return { ...state, outputQty: raw }
  return {
    ...state,
    outputQty: raw,
    lines: state.lines.map((line) => {
      if (line.edited || line.bomQty === null) return line
      const bomQty = tryPositiveQty(line.bomQty)
      if (!bomQty) return line
      return { ...line, qty: normalizeQty(scaleBomQty(bomQty, stdYield, outQty)) }
    }),
  }
}

export function setLineQty(state: ProductionFormState, key: string, raw: string): ProductionFormState {
  return {
    ...state,
    lines: state.lines.map((l) => (l.key === key ? { ...l, qty: raw, edited: true } : l)),
  }
}

export function removeLine(state: ProductionFormState, key: string): ProductionFormState {
  return { ...state, lines: state.lines.filter((l) => l.key !== key) }
}

export function addIngredientLines(
  state: ProductionFormState,
  picked: readonly { skuId: string; skuCode: string; productName: string; baseUomCode: string }[],
): ProductionFormState {
  const existing = new Set(state.lines.map((l) => l.skuId))
  const next = [...state.lines]
  for (const p of picked) {
    if (next.length >= PRODUCTION_MAX_LINES) break
    if (p.skuId === state.outputSkuId || existing.has(p.skuId)) continue
    existing.add(p.skuId)
    next.push({
      key: nextKey(),
      skuId: p.skuId,
      skuCode: p.skuCode,
      productName: p.productName,
      baseUomCode: p.baseUomCode,
      qty: '',
      bomQty: null,
      edited: false,
    })
  }
  return { ...state, lines: next }
}

export function setOutputSku(
  state: ProductionFormState,
  picked: { skuId: string; skuCode: string; productName: string; baseUomCode: string },
): ProductionFormState {
  return {
    ...state,
    outputSkuId: picked.skuId,
    outputSkuCode: picked.skuCode,
    outputName: picked.productName,
    outputUomCode: picked.baseUomCode,
    lines: state.lines.filter((l) => l.skuId !== picked.skuId),
  }
}

export function varianceText(std: string | null, actual: string): string | null {
  if (std === null || std.trim() === '' || actual.trim() === '') return null
  try {
    const s = parseQty(std.trim())
    const a = parseQty(actual.trim())
    const diff = new D(a).minus(s)
    if (diff.isZero()) return '0'
    const text = normalizeQty(parseQty(diff.abs().toFixed(4)))
    return diff.isPositive() ? `+${text}` : `-${text}`
  } catch {
    return null
  }
}

/** Locale text of a `varianceText` result, keeping its leading plus sign. */
export function formatVariance(diff: string, locale: LocaleId): string {
  return diff.startsWith('+') ? `+${formatQtyText(diff.slice(1), locale)}` : formatQtyText(diff, locale)
}

export function scaledStdQty(
  bomQty: string | null,
  stdYieldQty: string | null,
  outputQty: string,
): string | null {
  const b = tryPositiveQty(bomQty)
  const s = tryPositiveQty(stdYieldQty)
  const o = tryPositiveQty(outputQty)
  if (!b || !s || !o) return null
  return normalizeQty(scaleBomQty(b, s, o))
}

export function toProductionDraftInput(state: ProductionFormState) {
  return {
    ...(state.id ? { id: state.id } : {}),
    outletId: state.outletId,
    bomId: state.bomId,
    outputSkuId: state.outputSkuId,
    outputQty: state.outputQty.trim(),
    stdYieldQty: state.stdYieldQty,
    note: state.note.trim() || null,
    lines: state.lines
      .filter((l) => l.skuId !== '')
      .map((l) => ({
        skuId: l.skuId,
        qty: l.qty.trim(),
        // Standard quantity is the recipe quantity scaled to the actual yield, so the variance isolates waste or overuse.
        stdQty: scaledStdQty(l.bomQty, state.stdYieldQty, state.outputQty),
      })),
  }
}

export function fromProductionDetail(detail: ProductionDetailView): ProductionFormState {
  const stdYield = detail.stdYieldQty ? tryPositiveQty(detail.stdYieldQty) : null
  const outQty = tryPositiveQty(detail.outputQty)
  return {
    id: detail.id,
    outletId: detail.outletId,
    bomId: detail.bomId,
    outputSkuId: detail.outputSkuId,
    outputSkuCode: detail.outputSkuCode,
    outputName: detail.outputName,
    outputUomCode: detail.baseUomCode,
    outputQty: detail.outputQty,
    stdYieldQty: detail.stdYieldQty,
    note: detail.note ?? '',
    lines: detail.lines.map((l) => {
      const lineStd = tryPositiveQty(l.stdQty)
      let bomQty: string | null = null
      if (detail.bomId && stdYield && outQty && lineStd) {
        // The recipe quantity is exact, but only usable while it still explains the stored standard; a recipe
        // edited since falls back to inverting the stored value.
        const recipeQty = tryPositiveQty(l.recipeQty)
        bomQty =
          recipeQty && cmpQty(scaleBomQty(recipeQty, stdYield, outQty), lineStd) === 0
            ? normalizeQty(recipeQty)
            : normalizeQty(scaleBomQty(lineStd, outQty, stdYield))
      }
      const edited =
        l.stdQty !== null && normalizeQty(parseQty(l.qty)) !== normalizeQty(parseQty(l.stdQty))
      return {
        key: nextKey(),
        skuId: l.skuId,
        skuCode: l.skuCode,
        productName: l.productName,
        baseUomCode: l.baseUomCode,
        qty: l.qty,
        bomQty,
        edited,
      }
    }),
  }
}

export function copyFromProductionDetail(detail: ProductionDetailView): ProductionFormState {
  return { ...fromProductionDetail(detail), id: null }
}
