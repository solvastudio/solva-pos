import { afterAll, describe, expect, it } from 'vitest'
import { invoicePeriod } from '~/lib/kernel'
import {
  listSuppliers,
  nextDocNo,
  postGr,
  saveGrDraft,
  saveTransferDraft,
  sendTransfer,
} from '~/modules/inventory/public'
import { closePools, withTenant } from '~/server/db'
import { enableOutletInventory, setupInventoryTenant, type InventoryTenant } from './helpers/inventory'

function jakartaToday(): string {
  return new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10)
}

/** Posts one GR line (value 1,000) and returns the final document number. */
async function postOneGr(t: InventoryTenant, outletId: string): Promise<string> {
  const supId = (await listSuppliers(t.actor)).find((s) => s.isSystem)!.id
  const d = await saveGrDraft(t.actor, {
    outletId,
    supplierId: supId,
    noInvoiceReason: 'Doc-no test',
    lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', lineValue: 1000, unitCost: null }],
  })
  return (await postGr(t.actor, d.id)).docNo
}

async function tenantWithOutlets(prefix: string): Promise<InventoryTenant> {
  const t = await setupInventoryTenant(prefix)
  await enableOutletInventory(t.tenantId, t.outletA, '2026-11-01T00:00:00.000Z')
  await enableOutletInventory(t.tenantId, t.outletB, '2026-11-01T00:00:00.000Z')
  return t
}

describe('inventory document number {KIND}-{OUTLET}-{MMYY}-{SEQ4} (BR-STK-020)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('sequence increases per outlet and month: GR-OUT01-MMYY-0001, 0002', async () => {
    const t = await tenantWithOutlets('doc-seq')
    const mmyy = invoicePeriod(jakartaToday())
    expect(await postOneGr(t, t.outletA)).toBe(`GR-OUT01-${mmyy}-0001`)
    expect(await postOneGr(t, t.outletA)).toBe(`GR-OUT01-${mmyy}-0002`)
  })

  it('each document kind has its own sequence: TRF-OUT01-MMYY-0001 stays 0001 even after GR reached 0002', async () => {
    const t = await tenantWithOutlets('doc-kind')
    const bd = jakartaToday()
    const mmyy = invoicePeriod(bd)
    await postOneGr(t, t.outletA)
    await postOneGr(t, t.outletA)
    const draft = await saveTransferDraft(t.actor, {
      fromOutletId: t.outletA,
      toOutletId: t.outletB,
      businessDate: bd,
      lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qtyInput: '1' }],
    })
    const sent = await sendTransfer(t.actor, draft.id)
    expect(sent.docNo).toBe(`TRF-OUT01-${mmyy}-0001`)
  })

  it('a different outlet starts its sequence at 0001', async () => {
    const t = await tenantWithOutlets('doc-outlet')
    const mmyy = invoicePeriod(jakartaToday())
    await postOneGr(t, t.outletA)
    expect(await postOneGr(t, t.outletB)).toBe(`GR-OUT02-${mmyy}-0001`)
  })

  it('a different month starts its sequence at 0001 (MMYY from business_date)', async () => {
    const t = await tenantWithOutlets('doc-month')
    const nov = await withTenant(t.tenantId, (tx) =>
      nextDocNo(tx, { tenantId: t.tenantId, outletId: t.outletA, kind: 'GR', businessDate: '2026-11-20' }),
    )
    const dec = await withTenant(t.tenantId, (tx) =>
      nextDocNo(tx, { tenantId: t.tenantId, outletId: t.outletA, kind: 'GR', businessDate: '2026-12-05' }),
    )
    expect(nov).toBe('GR-OUT01-1126-0001')
    expect(dec).toBe('GR-OUT01-1226-0001')
  })

  it('parallel postings produce unique, consecutive numbers with no duplicates', async () => {
    const t = await tenantWithOutlets('doc-parallel')
    const mmyy = invoicePeriod(jakartaToday())
    const supId = (await listSuppliers(t.actor)).find((s) => s.isSystem)!.id
    const drafts: string[] = []
    for (let i = 0; i < 5; i++) {
      const d = await saveGrDraft(t.actor, {
        outletId: t.outletA,
        supplierId: supId,
        noInvoiceReason: 'Parallel doc-no test',
        lines: [{ skuId: t.skuA, uomId: t.pcsUomId, qty: '1', lineValue: 1000, unitCost: null }],
      })
      drafts.push(d.id)
    }
    const results = await Promise.all(drafts.map((id) => postGr(t.actor, id)))
    const numbers = results.map((r) => r.docNo).sort()
    expect(numbers).toEqual([
      `GR-OUT01-${mmyy}-0001`,
      `GR-OUT01-${mmyy}-0002`,
      `GR-OUT01-${mmyy}-0003`,
      `GR-OUT01-${mmyy}-0004`,
      `GR-OUT01-${mmyy}-0005`,
    ])
  })
})
