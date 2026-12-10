import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { normalizeQty, parseQty, type Qty } from '~/lib/kernel'
import { runtimeIdGenerator } from '~/lib/runtime-id'
import {
  applyMovements,
  listSuppliers,
  parseOpeningCsv,
  postGr,
  postOpeningBalance,
  previewOpeningBalance,
  saveGrDraft,
  saveGrrDraft,
  saveSupplier,
  type OpeningLineInput,
} from '~/modules/inventory/public'
import { closePools, withTenant } from '~/server/db'
import { addSkuUom, enableOutletInventory, setupInventoryTenant, type InventoryTenant } from './helpers/inventory'

async function setup(prefix: string) {
  const t = await setupInventoryTenant(prefix)
  await enableOutletInventory(t.tenantId, t.outletA, '2020-01-01T00:00:00.000Z')
  return t
}

const line = (t: InventoryTenant, physicalQty: string, extra: Partial<OpeningLineInput> = {}): OpeningLineInput => ({
  skuId: t.skuA,
  uomId: t.pcsUomId,
  physicalQty,
  unitPrice: null,
  isFree: false,
  ...extra,
})

const input = (t: InventoryTenant, lines: OpeningLineInput[]) => ({
  id: runtimeIdGenerator.newId(),
  outletId: t.outletA,
  lines,
})

async function balance(t: InventoryTenant) {
  return withTenant(t.tenantId, async (tx) => {
    const r = await tx.execute<{ qty: string; inventory_value: string; cost_unknown: boolean }>(sql`
      SELECT qty::text, inventory_value::text, cost_unknown FROM stock_balance
      WHERE tenant_id = ${t.tenantId} AND outlet_id = ${t.outletA} AND sku_id = ${t.skuA}`)
    const row = r.rows[0]!
    return { qty: normalizeQty(row.qty as Qty), value: Number(row.inventory_value), unknown: row.cost_unknown }
  })
}

async function receive(t: InventoryTenant, qty: string, unitCost: number) {
  const sups = await listSuppliers(t.actor)
  const supplierId = sups[0]?.id ?? (await saveSupplier(t.actor, { name: 'Sup OB', isPkp: false })).id
  const supplierRef = `INV-${runtimeIdGenerator.newId().slice(-8)}`
  const draft = await saveGrDraft(t.actor, {
    outletId: t.outletA,
    supplierId,
    supplierRef,
    lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty, unitCost }],
  })
  await postGr(t.actor, draft.id)
}

describe('opening balance (BR-STK-052)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('V-77: the price applies only to the added units', async () => {
    const t = await setup('ob-v77')
    await receive(t, '50', 8500)
    const req = input(t, [line(t, '80', { unitPrice: 7000 })])

    const preview = await previewOpeningBalance(t.actor, req)
    expect(preview.lines[0]).toMatchObject({ errorKey: null, basis: 'PRICE', value: 210000 })
    expect(await balance(t)).toMatchObject({ qty: '50', value: 425000 })

    await expect(postOpeningBalance(t.actor, req)).resolves.toMatchObject({ applied: true })
    expect(await balance(t)).toMatchObject({ qty: '80', value: 635000 })

    // The same request again does nothing.
    await expect(postOpeningBalance(t.actor, req)).resolves.toMatchObject({ applied: false })
    expect(await balance(t)).toMatchObject({ qty: '80', value: 635000 })
  })

  it('only once per SKU and outlet', async () => {
    const t = await setup('ob-once')
    await postOpeningBalance(t.actor, input(t, [line(t, '10')]))
    await expect(postOpeningBalance(t.actor, input(t, [line(t, '20')]))).rejects.toThrow(/openingAlreadyDone/)
  })

  it('can be posted while a goods receipt of the same item is being posted', async () => {
    const t = await setup('ob-with-gr')
    const sups = await listSuppliers(t.actor)
    const supplierId = sups[0]?.id ?? (await saveSupplier(t.actor, { name: 'Sup OB', isPkp: false })).id
    const draft = await saveGrDraft(t.actor, {
      outletId: t.outletA,
      supplierId,
      supplierRef: 'INV-PARALLEL',
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '5', unitCost: 1000 }],
    })

    await Promise.all([postGr(t.actor, draft.id), postOpeningBalance(t.actor, input(t, [line(t, '50')]))])
  })

  it('rejects a shelf quantity that is not more than the recorded stock', async () => {
    const t = await setup('ob-less')
    await receive(t, '50', 8500)
    await expect(postOpeningBalance(t.actor, input(t, [line(t, '40')]))).rejects.toThrow(/openingNotMore/)
  })

  it('a blank price leaves the cost unknown', async () => {
    const t = await setup('ob-blank')
    await postOpeningBalance(t.actor, input(t, [line(t, '80')]))
    expect(await balance(t)).toEqual({ qty: '80', value: 0, unknown: true })
  })

  it('old units without a price take the typed price too, and the preview counts them', async () => {
    const t = await setup('ob-old')
    // 10 pcs found by a stock count: on the shelf, but without a cost.
    const now = new Date().toISOString()
    await withTenant(t.tenantId, (tx) =>
      applyMovements(tx, { tenantId: t.tenantId, processedAt: now }, [
        {
          outletId: t.outletA,
          skuId: t.skuA,
          kind: 'ADJUST',
          qty: parseQty('10'),
          movementType: 'ADJUSTMENT',
          sourceType: 'STOCKTAKE_LINE',
          sourceId: runtimeIdGenerator.newId(),
          occurredAt: now,
          businessDate: now.slice(0, 10),
          order: 1,
        },
      ]),
    )
    const req = input(t, [line(t, '30', { unitPrice: 7000 })])

    const preview = await previewOpeningBalance(t.actor, req)
    expect(normalizeQty(preview.lines[0]!.oldUnpricedQty)).toBe('10')
    expect(preview.lines[0]!.value).toBe(140000)

    await postOpeningBalance(t.actor, req)
    expect(await balance(t)).toEqual({ qty: '30', value: 210000, unknown: false })
  })

  it('converts the chosen unit: 2 dus of 24 at 96000 each', async () => {
    const t = await setup('ob-dus')
    const dusId = await addSkuUom(t.tenantId, t.skuA, 'dus', 24)
    await postOpeningBalance(t.actor, input(t, [line(t, '2', { uomId: dusId, unitPrice: 96000 })]))
    expect(await balance(t)).toMatchObject({ qty: '48', value: 192000 })
  })

  it('cannot be returned to a supplier', async () => {
    const t = await setup('ob-grr')
    const req = input(t, [line(t, '10', { unitPrice: 1000 })])
    await postOpeningBalance(t.actor, req)
    const grLineId = await withTenant(t.tenantId, async (tx) => {
      const r = await tx.execute<{ id: string }>(sql`
        SELECT id FROM goods_receipt_line WHERE tenant_id = ${t.tenantId} AND goods_receipt_id = ${req.id}`)
      return r.rows[0]!.id
    })
    await expect(
      saveGrrDraft(t.actor, { goodsReceiptId: req.id, lines: [{ grLineId, qty: '1' }] }),
    ).rejects.toThrow(/grrOpeningNotAllowed/)
  })

  it('reads a CSV file into form lines', async () => {
    const t = await setup('ob-csv')
    const res = await parseOpeningCsv(t.actor, {
      csv: 'sku;satuan;stok_fisik;harga_modal;gratis\nINV-A;pcs;80;7000;\ninv-b;;5;;ya\n',
    })
    expect(res.errors).toEqual([])
    expect(res.lines).toEqual([
      { skuId: t.skuA, uomId: t.pcsUomId, physicalQty: '80', unitPrice: 7000, isFree: false },
      { skuId: t.skuB, uomId: t.pcsUomId, physicalQty: '5', unitPrice: null, isFree: true },
    ])
  })

  it('reports bad CSV rows with their row number', async () => {
    const t = await setup('ob-csv-bad')
    const res = await parseOpeningCsv(t.actor, {
      csv: 'sku;stok_fisik\nXXX;1\nINV-A;1,5\n',
    })
    expect(res.lines).toEqual([])
    expect(res.errors).toEqual([
      { row: 2, key: 'admin.stock.csv.skuUnknown' },
      { row: 3, key: 'admin.stock.csv.qtyInvalid' },
    ])
  })
})
