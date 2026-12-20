import { D, roundHalfUp } from '~/lib/kernel'
import { REPORT_MAX_TABLE_ROWS, type OptionSalesRow, type OptionSalesTotals } from '../shared'

/** One query row: an option sold on one SKU. */
export interface OptionGroupRow {
  readonly optionKey: string
  readonly modifierId: string | null
  readonly optionName: string
  readonly skuId: string | null
  /** Sum of option qty x line qty, as returned by PostgreSQL. */
  readonly optionQty: string
  readonly lineCount: number
  /** Sum of price delta x option qty x line qty, unrounded. */
  readonly deltaRaw: string
}

/** Per-portion cost estimate by modifier id then SKU id; null entries mean unknown. */
export type OptionCostMap = ReadonlyMap<string, ReadonlyMap<string, number | null>>

/** Half-up on the magnitude, so a negative price difference mirrors a positive one (BR-MNY-004). */
function roundHalfUpInt(x: InstanceType<typeof D>): number {
  const n: number = roundHalfUp(x)
  return n === 0 ? 0 : n
}

export interface FoldedOptionSales {
  readonly rows: readonly OptionSalesRow[]
  readonly totals: OptionSalesTotals
  readonly truncated: boolean
}

/**
 * Folds (option, SKU) groups into one row per option. `costs === null` means the actor may not view cost:
 * every cost and margin field is null. Rows are ordered by quantity (desc) then name for a stable output.
 */
export function foldOptionSales(
  groups: readonly OptionGroupRow[],
  costs: OptionCostMap | null,
): FoldedOptionSales {
  interface Acc {
    optionKey: string
    modifierId: string | null
    optionName: string
    qty: InstanceType<typeof D>
    lines: number
    delta: InstanceType<typeof D>
    cost: InstanceType<typeof D> | null
    costKnown: boolean
  }
  const byKey = new Map<string, Acc>()
  for (const g of groups) {
    let acc = byKey.get(g.optionKey)
    if (!acc) {
      acc = {
        optionKey: g.optionKey,
        modifierId: g.modifierId,
        optionName: g.optionName,
        qty: new D(0),
        lines: 0,
        delta: new D(0),
        cost: new D(0),
        costKnown: costs !== null,
      }
      byKey.set(g.optionKey, acc)
    }
    const qty = new D(g.optionQty)
    acc.qty = acc.qty.plus(qty)
    acc.lines += g.lineCount
    acc.delta = acc.delta.plus(new D(g.deltaRaw))
    if (costs !== null && acc.costKnown) {
      const perPortion =
        g.modifierId !== null && g.skuId !== null
          ? (costs.get(g.modifierId)?.get(g.skuId) ?? null)
          : null
      if (perPortion === null) {
        acc.costKnown = false
        acc.cost = null
      } else {
        acc.cost = (acc.cost ?? new D(0)).plus(qty.times(perPortion))
      }
    }
  }

  const rows: OptionSalesRow[] = [...byKey.values()]
    .sort((a, b) => b.qty.comparedTo(a.qty) || a.optionName.localeCompare(b.optionName))
    .map((a) => {
      const priceDeltaTotal = roundHalfUpInt(a.delta)
      const costTotal = costs !== null && a.costKnown && a.cost ? roundHalfUpInt(a.cost) : null
      return {
        optionKey: a.optionKey,
        modifierId: a.modifierId,
        optionName: a.optionName,
        optionQty: a.qty.toFixed(),
        lineCount: a.lines,
        priceDeltaTotal,
        costTotal,
        marginTotal: costTotal === null ? null : priceDeltaTotal - costTotal,
      }
    })

  const truncated = rows.length > REPORT_MAX_TABLE_ROWS
  const kept = truncated ? rows.slice(0, REPORT_MAX_TABLE_ROWS) : rows
  const priceDeltaTotal = rows.reduce((s, r) => s + r.priceDeltaTotal, 0)
  const allKnown = costs !== null && rows.every((r) => r.costTotal !== null)
  const costTotal = allKnown ? rows.reduce((s, r) => s + (r.costTotal ?? 0), 0) : null
  return {
    rows: kept,
    totals: {
      priceDeltaTotal,
      costTotal,
      marginTotal: costTotal === null ? null : priceDeltaTotal - costTotal,
    },
    truncated,
  }
}
