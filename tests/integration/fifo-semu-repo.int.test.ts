import { webcrypto } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { createIdGenerator, parseQty, toMoney } from '~/lib/kernel'
import { applyMovements } from '~/modules/inventory/public'
import { findGrInBalSeqs, sumLaterInQty } from '~/modules/inventory/server/fifo-semu.repo'
import { closePools, withTenant } from '~/server/db'
import { setupInventoryTenant } from './helpers/inventory'

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const b = new Uint32Array(1)
    webcrypto.getRandomValues(b)
    return b[0]!
  },
})

const PROCESSED = '2026-11-20T16:00:00.000Z'

afterAll(async () => {
  await closePools()
})

describe('fifo-semu repo (BR-HPP-009)', () => {
  it('finds GR_IN bal_seq and sums later inbound quantities with source exclusions', async () => {
    const t = await setupInventoryTenant('fifo-repo')
    const sourceA = idGen.newId()
    const graLine = idGen.newId()

    await withTenant(t.tenantId, async (tx) => {
      await applyMovements(tx, { tenantId: t.tenantId, actorId: t.actorUserId, processedAt: PROCESSED }, [
        {
          outletId: t.outletA,
          skuId: t.skuA,
          kind: 'IN',
          qty: parseQty('100'),
          valueIn: toMoney(100000),
          movementType: 'GR_IN',
          sourceType: 'GR_LINE',
          sourceId: sourceA,
          occurredAt: '2026-11-20T10:00:00.000Z',
          businessDate: '2026-11-20',
          order: 1,
        },
        {
          outletId: t.outletA,
          skuId: t.skuA,
          kind: 'OUT',
          qty: parseQty('40'),
          movementType: 'SALE',
          sourceType: 'SALE_LINE',
          sourceId: idGen.newId(),
          occurredAt: '2026-11-20T11:00:00.000Z',
          businessDate: '2026-11-20',
          order: 2,
        },
        {
          outletId: t.outletA,
          skuId: t.skuA,
          kind: 'IN',
          qty: parseQty('50'),
          valueIn: toMoney(60000),
          movementType: 'GR_IN',
          sourceType: 'GR_LINE',
          sourceId: idGen.newId(),
          occurredAt: '2026-11-20T12:00:00.000Z',
          businessDate: '2026-11-20',
          order: 3,
        },
      ])

      const seqs = await findGrInBalSeqs(tx, t.tenantId, t.outletA, [
        { grLineId: sourceA, skuId: t.skuA },
        { grLineId: sourceA, skuId: t.skuB },
        { grLineId: idGen.newId(), skuId: t.skuA },
      ])
      // Only the pair with a GR_IN movement is found; a wrong SKU or an unknown line is absent.
      expect([...seqs.entries()]).toEqual([[sourceA, 1]])
      // The anchor is only looked up at the receipt's own outlet.
      expect((await findGrInBalSeqs(tx, t.tenantId, t.outletB, [{ grLineId: sourceA, skuId: t.skuA }])).size).toBe(0)
      const seq = seqs.get(sourceA)

      const later1 = await sumLaterInQty(tx, t.tenantId, {
        outletId: t.outletA,
        skuId: t.skuA,
        afterBalSeq: seq!,
        excludeSourceIds: [],
      })
      expect(later1).toBe(parseQty('50'))

      await applyMovements(tx, { tenantId: t.tenantId, actorId: t.actorUserId, processedAt: PROCESSED }, [
        {
          outletId: t.outletA,
          skuId: t.skuA,
          kind: 'IN',
          qty: parseQty('5'),
          valueIn: toMoney(0),
          movementType: 'GR_ADJUSTMENT',
          sourceType: 'GRA_LINE',
          sourceId: graLine,
          occurredAt: '2026-11-20T13:00:00.000Z',
          businessDate: '2026-11-20',
          order: 1,
        },
      ])

      const withoutGra = await sumLaterInQty(tx, t.tenantId, {
        outletId: t.outletA,
        skuId: t.skuA,
        afterBalSeq: seq!,
        excludeSourceIds: [graLine],
      })
      const withGra = await sumLaterInQty(tx, t.tenantId, {
        outletId: t.outletA,
        skuId: t.skuA,
        afterBalSeq: seq!,
        excludeSourceIds: [],
      })
      expect(withoutGra).toBe(parseQty('50'))
      expect(withGra).toBe(parseQty('55'))
    })
  })
})
