import { webcrypto } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import { appendAuditBatch, streamAuditCsv, type AuditActorContext } from '~/modules/audit/public'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { __resetPushLimitsForTests } from '~/server/auth/rate-limit/push-limits'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { createTestTenant, uniqueSlug, withTestTenant } from './helpers/tenants'

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

function makeDeps(baseIso = '2026-11-19T10:00:00.000Z') {
  let step = 0
  const baseMs = Date.parse(baseIso)
  return {
    newId: () => idGen.newId(),
    nowIso: () => {
      step += 1
      return new Date(baseMs + step * 1000).toISOString()
    },
  }
}

async function collectCsv(gen: AsyncGenerator<string>): Promise<string> {
  const chunks: string[] = []
  for await (const c of gen) chunks.push(c)
  return chunks.join('')
}

beforeEach(() => {
  resetLimitersForTests()
  __resetPushLimitsForTests()
  resetCompositionForTests()
  composeServer()
})

afterAll(async () => {
  await closePools()
})

describe('streaming audit CSV export', () => {
  it('1. streams 1,200 entries across multiple 500-row pages in strictly ascending chain_seq', async () => {
    const t = await createTestTenant(uniqueSlug('audexp1'))
    const deps = makeDeps()
    await withTestTenant(t.id, (tx) =>
      appendAuditBatch(
        tx,
        Array.from({ length: 1200 }, (_, i) => ({
          action: 'price.changed',
          entityType: 'price_entry',
          entityId: idGen.newId(),
          afterData: { price: i + 1 },
          occurredAt: '2026-11-19T10:00:00.000Z',
        })),
        deps,
      ),
    )

    const actor: AuditActorContext = {
      tenantId: t.id,
      appUserId: idGen.newId(),
      outletIds: null,
      permissions: new Set(['audit.view']),
    }

    const csv = await collectCsv(streamAuditCsv(actor, {}))
    const lines = csv.trimEnd().split('\n')
    expect(lines[0]).toContain('chain_seq')
    expect(lines).toHaveLength(1201)
    for (let i = 1; i < lines.length; i += 1) {
      const seq = Number(lines[i]!.split(',')[0])
      expect(seq).toBe(i)
    }
  })

  it('2. includes ip_trunc column only when actor has audit.view_sensitive', async () => {
    const t = await createTestTenant(uniqueSlug('audexp2'))
    const baseActor = {
      tenantId: t.id,
      appUserId: idGen.newId(),
      outletIds: null,
    }

    const basicCsv = await collectCsv(
      streamAuditCsv({ ...baseActor, permissions: new Set(['audit.view']) }, {}),
    )
    expect(basicCsv.split('\n')[0]).not.toContain('ip_trunc')

    const sensitiveCsv = await collectCsv(
      streamAuditCsv(
        { ...baseActor, permissions: new Set(['audit.view', 'audit.view_sensitive']) },
        {},
      ),
    )
    expect(sensitiveCsv.split('\n')[0]).toContain('ip_trunc')
  })

  it('3 & 4. escapes formula triggers and expands multi-field product updates into multiple CSV lines', async () => {
    const t = await createTestTenant(uniqueSlug('audexp3'))
    await withTestTenant(t.id, (tx) =>
      appendAuditBatch(
        tx,
        [
          {
            action: 'product.updated',
            entityType: 'product',
            entityId: idGen.newId(),
            entityLabel: '=SUM(A1)',
            beforeData: { name: 'Lama', code: 'A1' },
            afterData: { name: 'Baru', code: 'B2' },
            occurredAt: '2026-11-19T10:00:00.000Z',
          },
        ],
        makeDeps(),
      ),
    )

    const actor: AuditActorContext = {
      tenantId: t.id,
      appUserId: idGen.newId(),
      outletIds: null,
      permissions: new Set(['audit.view']),
    }

    const csv = await collectCsv(streamAuditCsv(actor, {}))
    const lines = csv.trimEnd().split('\n')
    expect(lines).toHaveLength(3)
    expect(csv).toContain("'=SUM(A1)")
    expect(csv).toContain(',name,Lama,Baru,')
    expect(csv).toContain(',code,A1,B2,')
  })

  it('5 & 6. filters by ISO date range and outputs header-only for empty outlet scope', async () => {
    const t = await createTestTenant(uniqueSlug('audexp4'))
    await withTestTenant(t.id, (tx) =>
      appendAuditBatch(
        tx,
        [
          {
            action: 'product.created',
            entityType: 'product',
            entityLabel: 'Early',
            afterData: { name: 'Early' },
            occurredAt: '2026-11-19T09:00:00.000Z',
          },
          {
            action: 'product.created',
            entityType: 'product',
            entityLabel: 'Target',
            afterData: { name: 'Target' },
            occurredAt: '2026-11-19T10:30:00.000Z',
          },
        ],
        makeDeps(),
      ),
    )

    const rangeCsv = await collectCsv(
      streamAuditCsv(
        {
          tenantId: t.id,
          appUserId: idGen.newId(),
          outletIds: null,
          permissions: new Set(['audit.view']),
        },
        {
          fromDate: '2026-11-19T10:00:00.000Z',
          toDate: '2026-11-19T11:00:00.000Z',
        },
      ),
    )
    expect(rangeCsv.trimEnd().split('\n')).toHaveLength(2)
    expect(rangeCsv).toContain('Target')
    expect(rangeCsv).not.toContain('Early')

    const emptyScopeCsv = await collectCsv(
      streamAuditCsv(
        {
          tenantId: t.id,
          appUserId: idGen.newId(),
          outletIds: [],
          permissions: new Set(['audit.view']),
        },
        {},
      ),
    )
    expect(emptyScopeCsv.trimEnd().split('\n')).toHaveLength(1)
  })

  it('7. exports negative numbers as plain numbers and still escapes formula-like text', async () => {
    const t = await createTestTenant(uniqueSlug('audexp7'))
    await withTestTenant(t.id, (tx) =>
      appendAuditBatch(
        tx,
        [
          {
            action: 'shift.variance',
            entityType: 'shift',
            entityId: idGen.newId(),
            beforeData: { expected_cash: 115000 },
            afterData: { variance: -95000, note: '-1+1' },
            occurredAt: '2026-11-19T10:00:00.000Z',
          },
        ],
        makeDeps(),
      ),
    )

    const actor: AuditActorContext = {
      tenantId: t.id,
      appUserId: idGen.newId(),
      outletIds: null,
      permissions: new Set(['audit.view']),
    }

    const csv = await collectCsv(streamAuditCsv(actor, {}))
    expect(csv).toContain(',variance,,-95000,')
    expect(csv).not.toContain("'-95000")
    expect(csv).toContain(",note,,'-1+1,")
  })
})
