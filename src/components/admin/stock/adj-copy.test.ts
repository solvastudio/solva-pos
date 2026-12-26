import { describe, expect, it, vi } from 'vitest'
import type { previewMenuWasteFn } from '~/functions/inventory/stock-write.fn'
import { buildAdjCopy } from './adj-copy'
import type { AdjDetailView } from './stock-doc-types'

const OUTLET_ID = '00000000-0000-4000-8000-000000000021'
const SKU_MILK = '00000000-0000-4000-8000-000000000001'
const SKU_MENU = '00000000-0000-4000-8000-000000000003'
const UOM_ID = '00000000-0000-4000-8000-000000000011'

const CANCELED_MENU_DETAIL: AdjDetailView = {
  id: 'adj-c',
  docNo: 'ADJ-C',
  status: 'CANCELED',
  cancelReason: 'salah',
  outletId: OUTLET_ID,
  businessDate: '2026-12-01',
  reason: 'RUSAK',
  productionOrderId: null,
  productionDocNo: null,
  note: 'old note',
  totalValueDelta: null,
  lines: [
    {
      id: 'l1',
      lineNo: 1,
      skuId: SKU_MILK,
      skuCode: 'OLD-MILK',
      productName: 'Retired Milk',
      uomId: UOM_ID,
      uomCode: 'pcs',
      direction: 'OUT',
      qty: '300',
      qtyBase: '300',
      fromMenuSkuId: SKU_MENU,
      fromMenuPortions: '2',
      valueDelta: null,
    },
  ],
}

describe('buildAdjCopy', () => {
  it('re-expands menu waste groups when copying a CANCELED adjustment', async () => {
    const previewMock = vi.fn(async () => ({
      ok: true as const,
      data: [{ skuId: SKU_MILK, uomId: UOM_ID, uomCode: 'pcs', qty: '300' }],
    })) as unknown as typeof previewMenuWasteFn

    const result = await buildAdjCopy(CANCELED_MENU_DETAIL, new Set([SKU_MILK, SKU_MENU]), previewMock)

    expect(previewMock).toHaveBeenCalledWith({
      data: { menuSkuId: SKU_MENU, portions: '2' },
    })
    expect(result.skipped).toBe(0)
    expect(result.state.id).toBeNull()
    expect(result.state.note).toBe('')
    expect(result.state.lines).toEqual([
      expect.objectContaining({
        skuId: SKU_MILK,
        uomId: UOM_ID,
        uomCode: 'pcs',
        qty: '300',
        direction: 'OUT',
        fromMenuSkuId: SKU_MENU,
        fromMenuPortions: '2',
      }),
    ])
  })

  it('asks for every menu at once and keeps the document order', async () => {
    const SKU_SECOND = '00000000-0000-4000-8000-000000000004'
    const detail: AdjDetailView = {
      ...CANCELED_MENU_DETAIL,
      lines: [
        ...CANCELED_MENU_DETAIL.lines,
        { ...CANCELED_MENU_DETAIL.lines[0]!, id: 'l2', lineNo: 2, fromMenuSkuId: SKU_SECOND, fromMenuPortions: '1' },
      ],
    }
    const answers: Array<() => void> = []
    const previewMock = vi.fn(
      ({ data }: { data: { menuSkuId: string } }) =>
        new Promise((resolve) => {
          answers.push(() =>
            resolve({ ok: true, data: [{ skuId: SKU_MILK, uomId: UOM_ID, uomCode: 'pcs', qty: data.menuSkuId.slice(-1) }] }),
          )
        }),
    )

    const copy = buildAdjCopy(
      detail,
      new Set([SKU_MILK, SKU_MENU, SKU_SECOND]),
      previewMock as unknown as typeof previewMenuWasteFn,
    )
    expect(previewMock).toHaveBeenCalledTimes(2)
    answers.reverse().forEach((answer) => answer())

    expect((await copy).state.lines.map((l) => l.fromMenuSkuId)).toEqual([SKU_MENU, SKU_SECOND])
  })

  it('skips a menu group when its menu SKU is inactive without calling preview', async () => {
    const previewMock = vi.fn() as unknown as typeof previewMenuWasteFn
    const result = await buildAdjCopy(CANCELED_MENU_DETAIL, new Set([SKU_MILK]), previewMock)

    expect(previewMock).not.toHaveBeenCalled()
    expect(result.skipped).toBe(1)
  })

  it('increments skipped when menu preview returns ok false', async () => {
    const previewMock = vi.fn(async () => ({
      ok: false as const,
      errorKey: 'admin.stock.err.menuFailed',
    })) as unknown as typeof previewMenuWasteFn

    const result = await buildAdjCopy(CANCELED_MENU_DETAIL, new Set([SKU_MILK, SKU_MENU]), previewMock)

    expect(previewMock).toHaveBeenCalledTimes(1)
    expect(result.skipped).toBe(1)
  })
})
