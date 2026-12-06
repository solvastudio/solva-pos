import { describe, expect, it } from 'vitest'
import type { TenantTx } from '~/server/db'
import { deleteBillItemModifiersByItemIds } from './bill.repo'

/** Fake transaction that counts `delete(...).where(...)` statements. */
function makeCountingTx() {
  const counter = { deletes: 0 }
  const tx = {
    delete: () => ({
      where: async () => {
        counter.deletes += 1
      },
    }),
  }
  return { tx: tx as unknown as TenantTx, counter }
}

const ids = (n: number) => Array.from({ length: n }, (_, i) => `item-${i}`)

describe('fnb/bill.repo deleteBillItemModifiersByItemIds', () => {
  it('sends no statement for an empty list', async () => {
    const { tx, counter } = makeCountingTx()
    await deleteBillItemModifiersByItemIds(tx, 'tenant-1', [])
    expect(counter.deletes).toBe(0)
  })

  it('uses one statement up to 500 ids and a second one from 501 ids', async () => {
    const exact = makeCountingTx()
    await deleteBillItemModifiersByItemIds(exact.tx, 'tenant-1', ids(500))
    expect(exact.counter.deletes).toBe(1)

    const over = makeCountingTx()
    await deleteBillItemModifiersByItemIds(over.tx, 'tenant-1', ids(501))
    expect(over.counter.deletes).toBe(2)
  })
})
