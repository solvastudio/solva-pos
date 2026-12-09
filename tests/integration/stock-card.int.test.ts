import { webcrypto } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { shiftYmd } from '~/lib/contracts/report-range'
import { createIdGenerator, parseQty, toMoney } from '~/lib/kernel'
import {
  applyMovements,
  exportStockCardCsv,
  getGr,
  getStockCard,
  listSuppliers,
  postGr,
  postGrAdjustment,
  saveGrDraft,
  saveGraDraft,
} from '~/modules/inventory/public'
import { closePools, withTenant } from '~/server/db'
import { enableOutletInventory, setupInventoryTenant } from './helpers/inventory'

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const b = new Uint32Array(1)
    webcrypto.getRandomValues(b)
    return b[0]!
  },
})

function todayIso(): string {
  return new Date().toISOString().slice(0, 10)
}

describe('Stock card (FR-INV-018, FR-INV-019)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('lists V-58 movements + COGS adjustment row with document numbers and hides cost without view_cost', async () => {
    const t = await setupInventoryTenant('sc-v58')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const supplierId = (await listSuppliers(t.actor)).find((s) => s.isSystem)!.id

    const d1 = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId,
      supplierRef: 'SC-1',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '100', unitCost: 1000 }],
    })
    await postGr(t.actor, d1.id)
    const grA = await getGr(t.actor, d1.id)

    await withTenant(t.tenantId, (tx) =>
      applyMovements(tx, { tenantId: t.tenantId, actorId: t.actorUserId, processedAt: new Date().toISOString() }, [
        {
          outletId: t.outletA,
          skuId: t.skuA,
          kind: 'OUT',
          qty: parseQty('40'),
          movementType: 'SALE',
          sourceType: 'SALE_LINE',
          sourceId: idGen.newId(),
          occurredAt: new Date().toISOString(),
          businessDate: grA.businessDate,
          order: 1,
        },
      ]),
    )

    const d2 = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId,
      supplierRef: 'SC-2',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '50', unitCost: 1200 }],
    })
    await postGr(t.actor, d2.id)

    const graDraft = await saveGraDraft(t.actor, {
      goodsReceiptId: grA.id,
      reason: 'BIAYA_SUSULAN',
      lines: [{ grLineId: grA.lines[0]!.id, valueDelta: 10000 }],
    })
    const graPosted = await postGrAdjustment(t.actor, graDraft.id)

    const today = grA.businessDate
    const card = await getStockCard(t.actor, { outletId: t.outletA, skuId: t.skuA, from: today, to: today })
    expect(card.hasNext).toBe(false)
    expect(card.rows.map((r) => (r.kind === 'COGS' ? 'COGS' : r.movementType))).toEqual([
      'GR_IN',
      'SALE',
      'GR_IN',
      'VALUE_ADJUSTMENT',
      'COGS',
    ])
    expect(card.rows[0]?.docNo).toBe(grA.docNo)
    expect(card.rows[3]?.qtyDelta).toBe('0')
    expect(card.rows[3]?.valueAfter).toBe(126000)
    expect(card.rows[4]?.valueDelta).toBe(4000)
    expect(card.rows[4]?.docNo).toBe(graPosted.docNo)

    const noCostActor = {
      ...t.actor,
      permissions: new Set([...t.actor.permissions].filter((p) => p !== 'inventory.view_cost')),
    }
    const masked = await getStockCard(noCostActor, { outletId: t.outletA, skuId: t.skuA, from: today, to: today })
    expect(masked.rows.every((r) => r.kind === 'MOVEMENT')).toBe(true)
    expect(masked.rows.every((r) => r.valueDelta === null && r.valueAfter === null)).toBe(true)

    const csvRes = await exportStockCardCsv(noCostActor, { outletId: t.outletA, skuId: t.skuA, from: today, to: today })
    const header = csvRes.csv.split('\n')[0]!
    expect(header).not.toContain('value_delta')
    expect(header).not.toContain('value_after')

    const noPermActor: typeof t.actor = { ...t.actor, permissions: new Set() }
    await expect(
      getStockCard(noPermActor, { outletId: t.outletA, skuId: t.skuA, from: today, to: today }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('paginates at 100 rows per page', async () => {
    const t = await setupInventoryTenant('sc-page')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const today = todayIso()
    const now = new Date().toISOString()

    await withTenant(t.tenantId, (tx) =>
      applyMovements(
        tx,
        { tenantId: t.tenantId, actorId: t.actorUserId, processedAt: now },
        Array.from({ length: 101 }, (_, i) => ({
          outletId: t.outletA,
          skuId: t.skuA,
          kind: 'IN' as const,
          qty: parseQty('1'),
          valueIn: toMoney(100),
          movementType: 'GR_IN' as const,
          sourceType: 'GR_LINE' as const,
          sourceId: idGen.newId(),
          occurredAt: now,
          businessDate: today,
          order: i + 1,
        })),
      ),
    )

    const page0 = await getStockCard(t.actor, { outletId: t.outletA, skuId: t.skuA, from: today, to: today, page: 0 })
    expect(page0.rows).toHaveLength(100)
    expect(page0.hasNext).toBe(true)

    const page1 = await getStockCard(t.actor, { outletId: t.outletA, skuId: t.skuA, from: today, to: today, page: 1 })
    expect(page1.rows).toHaveLength(1)
    expect(page1.hasNext).toBe(false)
  })

  it('uses the last 7 business days of the outlet when no range is given', async () => {
    const t = await setupInventoryTenant('sc-default-range')
    await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
    const supplierId = (await listSuppliers(t.actor)).find((s) => s.isSystem)!.id
    const draft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId,
      supplierRef: 'SC-R1',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '10', unitCost: 1000 }],
    })
    await postGr(t.actor, draft.id)
    const gr = await getGr(t.actor, draft.id)
    const today = gr.businessDate

    // The clock sits on the business date of the posted receipt: the default range ends there.
    const nowToday = () => `${today}T05:00:00.000Z`
    const byDefault = await getStockCard(t.actor, { outletId: t.outletA, skuId: t.skuA }, { nowIso: nowToday })
    expect(byDefault.range).toEqual({ from: shiftYmd(today, -6), to: today })
    expect(byDefault.rows.map((r) => r.movementType)).toEqual(['GR_IN'])

    // Eight days later the receipt is outside the default range.
    const later = () => `${shiftYmd(today, 8)}T05:00:00.000Z`
    const outside = await getStockCard(t.actor, { outletId: t.outletA, skuId: t.skuA }, { nowIso: later })
    expect(outside.range.to).toBe(shiftYmd(today, 8))
    expect(outside.rows).toEqual([])

    // An explicit range is used as given and is echoed back.
    const explicit = await getStockCard(t.actor, { outletId: t.outletA, skuId: t.skuA, from: today, to: today })
    expect(explicit.range).toEqual({ from: today, to: today })
    expect(explicit.rows).toHaveLength(1)

    // The CSV file name carries the resolved range.
    const csv = await exportStockCardCsv(t.actor, { outletId: t.outletA, skuId: t.skuA }, { nowIso: nowToday })
    expect(csv.filename).toContain(`${shiftYmd(today, -6)}-${today}`)

    // Only one of the two dates is a validation error.
    await expect(getStockCard(t.actor, { outletId: t.outletA, skuId: t.skuA, from: today })).rejects.toThrow()
  })
})
