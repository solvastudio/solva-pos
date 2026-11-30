import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import { appendAudit, appendAuditBatch, verifyAuditChain } from '~/modules/audit/public'
import { closePools, withTenantReadOnly } from '~/server/db'
import { createTestTenant, uniqueSlug, withTestTenant } from './helpers/tenants'

const testIds = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

function makeDeps(baseIso = '2026-11-29T10:00:00.000Z') {
  let step = 0
  const baseMs = Date.parse(baseIso)
  return {
    newId: () => testIds.newId(),
    nowIso: () => {
      step += 1
      return new Date(baseMs + step * 10).toISOString()
    },
  }
}

describe('audit batch hash-chain load gate', () => {
  afterAll(async () => {
    await closePools()
  })

  it('1. appends 500 entries in a single batch within 5000 ms and verifies cleanly', async () => {
    const t = await createTestTenant(uniqueSlug('audload'))
    const deps = makeDeps()
    const entries = Array.from({ length: 500 }, (_, i) => ({
      action: 'price.changed',
      entityType: 'price_entry',
      entityId: testIds.newId(),
      afterData: { price: 1000 + i },
      occurredAt: '2026-11-29T10:00:00.000Z',
    }))

    const t0 = performance.now()
    await withTestTenant(t.id, (tx) => appendAuditBatch(tx, entries, deps))
    const elapsedMs = performance.now() - t0
    console.info(`audit-batch-load 500 entries elapsedMs=${elapsedMs.toFixed(1)}`)

    expect(elapsedMs).toBeLessThanOrEqual(5000)

    await withTenantReadOnly(t.id, async (tx) => {
      expect(await verifyAuditChain(tx)).toEqual({ ok: true, checked: 500 })
    })
  })

  it('2. interleaves a 200-entry batch concurrently with 20 single appends without chain gaps', async () => {
    const t = await createTestTenant(uniqueSlug('audconc2'))
    const deps = makeDeps()
    const batchEntries = Array.from({ length: 200 }, (_, i) => ({
      action: 'price.changed',
      entityType: 'price_entry',
      entityId: testIds.newId(),
      afterData: { price: 2000 + i },
      occurredAt: '2026-11-29T10:00:00.000Z',
    }))

    const t0 = performance.now()
    await Promise.all([
      withTestTenant(t.id, (tx) => appendAuditBatch(tx, batchEntries, deps)),
      ...Array.from({ length: 20 }, (_, i) =>
        withTestTenant(t.id, (tx) =>
          appendAudit(
            tx,
            {
              action: 'price.changed',
              entityType: 'price_entry',
              entityId: testIds.newId(),
              afterData: { price: 5000 + i },
              occurredAt: '2026-11-29T10:00:00.000Z',
            },
            deps,
          ),
        ),
      ),
    ])
    const elapsedMs = performance.now() - t0
    console.info(`audit-batch-load concurrent 200+20 elapsedMs=${elapsedMs.toFixed(1)}`)

    await withTenantReadOnly(t.id, async (tx) => {
      const seqsRes = await tx.execute(sql`SELECT chain_seq FROM audit_log ORDER BY chain_seq`)
      const seqs = (seqsRes.rows as Array<{ chain_seq: number | string }>).map((r) =>
        Number(r.chain_seq),
      )
      expect(seqs).toEqual(Array.from({ length: 220 }, (_, i) => i + 1))
      expect(await verifyAuditChain(tx)).toEqual({ ok: true, checked: 220 })
    })
  })
})
