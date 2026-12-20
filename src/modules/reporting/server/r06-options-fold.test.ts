import { describe, expect, it } from 'vitest'
import { foldOptionSales, type OptionCostMap, type OptionGroupRow } from './r06-options-fold'

const EXTRA = 'mod-extra-shot'
const LESS = 'mod-less-sugar'
const KOPI = 'sku-kopi-susu'
const TEH = 'sku-es-teh'

const groups: OptionGroupRow[] = [
  { optionKey: EXTRA, modifierId: EXTRA, optionName: 'Extra Shot', skuId: KOPI, optionQty: '2.0000', lineCount: 1, deltaRaw: '8000.0000' },
  { optionKey: EXTRA, modifierId: EXTRA, optionName: 'Extra Shot', skuId: TEH, optionQty: '2.0000', lineCount: 1, deltaRaw: '8000.0000' },
  { optionKey: LESS, modifierId: LESS, optionName: 'Less Sugar', skuId: KOPI, optionQty: '1.0000', lineCount: 1, deltaRaw: '0' },
]
const costs: OptionCostMap = new Map([
  [EXTRA, new Map<string, number | null>([[KOPI, 2000], [TEH, 2000]])],
  [LESS, new Map<string, number | null>([[KOPI, -100]])],
])

describe('foldOptionSales', () => {
  it('reproduces the R-06 PRD example', () => {
    const r = foldOptionSales(groups, costs)
    expect(r.rows.map((x) => x.optionName)).toEqual(['Extra Shot', 'Less Sugar'])
    expect(r.rows[0]).toMatchObject({ optionQty: '4', lineCount: 2, priceDeltaTotal: 16000, costTotal: 8000, marginTotal: 8000 })
    expect(r.rows[1]).toMatchObject({ optionQty: '1', lineCount: 1, priceDeltaTotal: 0, costTotal: -100, marginTotal: 100 })
    expect(r.totals).toEqual({ priceDeltaTotal: 16000, costTotal: 7900, marginTotal: 8100 })
    expect(r.truncated).toBe(false)
  })

  it('hides every cost field when costs is null', () => {
    const r = foldOptionSales(groups, null)
    expect(r.rows.every((x) => x.costTotal === null && x.marginTotal === null)).toBe(true)
    expect(r.totals.costTotal).toBeNull()
    expect(r.totals.priceDeltaTotal).toBe(16000)
  })

  it('makes cost unknown when one group is unknown, but keeps other options known', () => {
    const partial: OptionCostMap = new Map([
      [EXTRA, new Map<string, number | null>([[KOPI, 2000], [TEH, null]])],
      [LESS, new Map<string, number | null>([[KOPI, -100]])],
    ])
    const r = foldOptionSales(groups, partial)
    expect(r.rows[0]).toMatchObject({ costTotal: null, marginTotal: null })
    expect(r.rows[1]).toMatchObject({ costTotal: -100 })
    expect(r.totals.costTotal).toBeNull()
  })

  it('reports a deleted option by name with unknown cost', () => {
    const r = foldOptionSales(
      [{ optionKey: 'name:extra shot', modifierId: null, optionName: 'Extra Shot', skuId: KOPI, optionQty: '5', lineCount: 5, deltaRaw: '20000' }],
      costs,
    )
    expect(r.rows[0]).toMatchObject({ modifierId: null, priceDeltaTotal: 20000, costTotal: null })
  })

  it('rounds half-up once per row, including negatives', () => {
    const pos = foldOptionSales(
      [{ optionKey: 'a', modifierId: null, optionName: 'A', skuId: null, optionQty: '1.5', lineCount: 1, deltaRaw: '1501.5' }],
      null,
    )
    expect(pos.rows[0]?.priceDeltaTotal).toBe(1502)
    const neg = foldOptionSales(
      [{ optionKey: 'b', modifierId: null, optionName: 'B', skuId: null, optionQty: '1.5', lineCount: 1, deltaRaw: '-1501.5' }],
      null,
    )
    expect(neg.rows[0]?.priceDeltaTotal).toBe(-1502)
  })

  it('orders ties by name', () => {
    const r = foldOptionSales(
      [
        { optionKey: 'z', modifierId: null, optionName: 'Zeta', skuId: null, optionQty: '1', lineCount: 1, deltaRaw: '0' },
        { optionKey: 'a', modifierId: null, optionName: 'Alpha', skuId: null, optionQty: '1', lineCount: 1, deltaRaw: '0' },
      ],
      null,
    )
    expect(r.rows.map((x) => x.optionName)).toEqual(['Alpha', 'Zeta'])
  })
})
