import { webcrypto } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import { appendAudit, appendAuditBatch } from '~/modules/audit/public'
import {
  escapeCsvCell,
  listAudit,
  listAuditFilterOptions,
  streamAuditCsv,
  verifyTenantAuditChain,
  type AuditActorContext,
} from '~/modules/audit/public'
import { HIGH_RISK_ACTIONS } from '~/modules/audit/shared'
import {
  __clearDeviceAuthCacheForTests,
  __clearTenantCacheForTests,
  createLegalEntity,
  createOutlet,
  createTenant,
  updateOutletTaxSettings,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { __resetPushLimitsForTests } from '~/server/auth/rate-limit/push-limits'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { resetEnvForTests } from '~/server/env'
import { adminClient, withClient } from './helpers/db'
import { createTestTenant, uniqueSlug, withTestTenant } from './helpers/tenants'

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: idGen.newId(), email: 'op-audit-q@example.test' }

beforeEach(() => {
  resetEnvForTests()
  __clearTenantCacheForTests()
  __clearDeviceAuthCacheForTests()
  resetLimitersForTests()
  __resetPushLimitsForTests()
  resetCompositionForTests()
  composeServer()
})

afterAll(async () => {
  await closePools()
})

describe('audit viewer, CSV formula escaping, and hash-chain verification', () => {
  it('filters audit entries, orders by chain_seq, escapes formula injection in CSV, and detects hash tampering', async () => {
    const slug = uniqueSlug('audq')
    const ownerEmail = `owner-${slug}@example.test`
    const created = await createTenant(testOp, {
      name: `Aud ${slug}`,
      slug,
      ownerEmail,
      ownerDisplayName: 'Owner Aud',
    })
    const ownerUserId = created.ownerInvite.appUserId
    const ownerIdentity: IdentityAuthActor = {
      tenantId: created.tenantId,
      tenantSlug: slug,
      authOrgId: 'org-audq',
      appUserId: ownerUserId,
      outletIds: null,
      permissions: new Set(PERMISSION_CODES),
    }
    const auditActor: AuditActorContext = ownerIdentity

    const le = await createLegalEntity(ownerIdentity, { name: 'PT Aud', npwp: null, isPkp: false })
    const out1 = await createOutlet(ownerIdentity, {
      legalEntityId: le.id,
      code: 'O1',
      name: 'Outlet 1',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'INCLUSIVE',
      taxProfile: 'NONE',
    })

    await updateOutletTaxSettings(
      ownerIdentity,
      {
        outletId: out1.id,
        taxProfile: 'PB1',
        priceTaxMode: 'EXCLUSIVE',
        cashRoundingUnit: 100,
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: false,
      },
      { nowIso: () => '2026-11-20T05:00:00.000Z' },
    )

    // Inject an audit entry whose reasonText starts with '=' (CSV formula injection vector!)
    await withTenant(created.tenantId, async (tx) => {
      await appendAudit(
        tx,
        {
          action: 'gap.explained',
          entityType: 'invoice_gap',
          entityId: idGen.newId(),
          outletId: out1.id,
          actorUserId: ownerUserId,
          reasonText: '=CMD("calc")',
          occurredAt: '2026-11-20T06:00:00.000Z',
        },
        { newId: () => idGen.newId(), nowIso: () => '2026-11-20T06:00:00.000Z' },
      )
    })

    // 1. Query returns AuditPage ordered descending by chain_seq & filtered by action
    const allPage = await listAudit(auditActor)
    expect(allPage.rows.length).toBeGreaterThanOrEqual(3)
    for (let i = 1; i < allPage.rows.length; i += 1) {
      expect(allPage.rows[i]!.chainSeq).toBeLessThan(allPage.rows[i - 1]!.chainSeq)
    }

    const onlyGap = await listAudit(auditActor, {
      action: 'gap.explained',
      actorUserId: ownerUserId,
      fromDate: '2026-11-20',
      toDate: '2026-11-20',
    })
    expect(onlyGap.rows).toHaveLength(1)
    expect(onlyGap.rows[0]!.reasonText).toBe('=CMD("calc")')

    // 2. CSV escapes formula prefixes safely
    expect(escapeCsvCell('=1+1')).toBe("'=1+1")
    expect(escapeCsvCell('+SUM(A1)')).toBe("'+SUM(A1)")
    expect(escapeCsvCell('@IMPORT')).toBe("'@IMPORT")
    // Plain numbers stay numeric; anything else starting with "-" is still escaped.
    expect(escapeCsvCell('-95000')).toBe('-95000')
    expect(escapeCsvCell('-12.5')).toBe('-12.5')
    expect(escapeCsvCell('-1+1')).toBe("'-1+1")
    expect(escapeCsvCell('--1')).toBe("'--1")
    expect(escapeCsvCell('-')).toBe("'-")
    expect(escapeCsvCell('+5')).toBe("'+5")
    const chunks: string[] = []
    for await (const c of streamAuditCsv(auditActor, { action: 'gap.explained' })) {
      chunks.push(c)
    }
    const exportedCsv = chunks.join('')
    expect(exportedCsv).toContain("'=CMD(")
    expect(exportedCsv).not.toMatch(/^=CMD|,=CMD/m)

    // 3. Chain verification passes cleanly
    const cleanVerify = await verifyTenantAuditChain(auditActor)
    expect(cleanVerify.ok).toBe(true)

    // 4. Tampering audit_log row (via adminClient with trigger temporarily disabled) detects ROW_HASH corruption
    const target = onlyGap.rows[0]!
    await withClient(adminClient, async (c) => {
      await c.query('BEGIN')
      await c.query('ALTER TABLE audit_log DISABLE TRIGGER audit_log_immutable')
      await c.query(
        'UPDATE audit_log SET reason_text = $1 WHERE tenant_id = $2::uuid AND id = $3::uuid',
        ['tampered', created.tenantId, target.id],
      )
      await c.query('ALTER TABLE audit_log ENABLE TRIGGER audit_log_immutable')
      await c.query('COMMIT')
    })
    const brokenVerify = await verifyTenantAuditChain(auditActor)
    expect(brokenVerify).toEqual({
      ok: false,
      brokenAtSeq: target.chainSeq,
      reason: 'ROW_HASH',
    })
  })

  it('treats an actor without an outlet scope as having no outlets, while null still means every outlet', async () => {
    const slug = uniqueSlug('audu')
    const created = await createTenant(testOp, {
      name: `Aud ${slug}`,
      slug,
      ownerEmail: `owner-${slug}@example.test`,
      ownerDisplayName: 'Owner Aud',
    })
    const base = {
      tenantId: created.tenantId,
      appUserId: created.ownerInvite.appUserId,
      permissions: new Set(['audit.view']),
    }
    const tenantWide: AuditActorContext = { ...base, outletIds: null }
    const unscoped: AuditActorContext = { ...base, outletIds: undefined }
    const someOutlet = idGen.newId()

    // null is tenant-wide access: tenant-level entries are visible and any outlet filter is allowed.
    expect((await listAudit(tenantWide)).rows.length).toBeGreaterThan(0)
    await expect(listAudit(tenantWide, { outletId: someOutlet })).resolves.toMatchObject({
      rows: [],
      total: 0,
      nextCursor: null,
    })

    // A missing scope fails closed.
    await expect(listAudit(unscoped)).resolves.toMatchObject({
      rows: [],
      total: 0,
      nextCursor: null,
    })
    await expect(listAudit(unscoped, { outletId: someOutlet })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    const unscopedChunks: string[] = []
    for await (const c of streamAuditCsv(unscoped, {})) {
      unscopedChunks.push(c)
    }
    expect(unscopedChunks).toHaveLength(1)
  })
})

describe('audit query cursor pagination, filters, history, and sensitive masking', () => {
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

  it('1 & 2. paginates 120 entries via cursor with accurate total and no overlap', async () => {
    const t = await createTestTenant(uniqueSlug('audpg'))
    const deps = makeDeps()
    await withTestTenant(t.id, (tx) =>
      appendAuditBatch(
        tx,
        Array.from({ length: 120 }, (_, i) => ({
          action: 'price.changed',
          entityType: 'price_entry',
          entityId: idGen.newId(),
          afterData: { idx: i + 1 },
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

    const p1 = await listAudit(actor, { limit: 50 })
    expect(p1.rows).toHaveLength(50)
    expect(p1.total).toBe(120)
    expect(p1.rows[0]!.chainSeq).toBe(120)
    expect(p1.rows[49]!.chainSeq).toBe(71)
    expect(p1.nextCursor).toBe(71)
    expect(p1.offset).toBe(0)

    const p2 = await listAudit(actor, { limit: 50, cursor: p1.nextCursor })
    expect(p2.rows).toHaveLength(50)
    expect(p2.total).toBe(120)
    expect(p2.rows[0]!.chainSeq).toBe(70)
    expect(p2.rows[49]!.chainSeq).toBe(21)
    expect(p2.nextCursor).toBe(21)
    expect(p2.offset).toBe(50)

    const p3 = await listAudit(actor, { limit: 50, cursor: p2.nextCursor })
    expect(p3.rows).toHaveLength(20)
    expect(p3.total).toBe(120)
    expect(p3.rows[0]!.chainSeq).toBe(20)
    expect(p3.rows[19]!.chainSeq).toBe(1)
    expect(p3.nextCursor).toBeNull()
    expect(p3.offset).toBe(100)
  })

  it('3 & 4. filters entityLabel case-insensitively and escapes LIKE wildcards', async () => {
    const t = await createTestTenant(uniqueSlug('audsch'))
    const deps = makeDeps()
    await withTestTenant(t.id, (tx) =>
      appendAuditBatch(
        tx,
        [
          {
            action: 'product.created',
            entityType: 'product',
            entityLabel: 'Es Teh Manis',
            occurredAt: '2026-11-19T10:00:00.000Z',
          },
          {
            action: 'product.created',
            entityType: 'product',
            entityLabel: 'Kopi',
            occurredAt: '2026-11-19T10:00:01.000Z',
          },
          {
            action: 'product.created',
            entityType: 'product',
            entityLabel: 'Diskon 50%',
            occurredAt: '2026-11-19T10:00:02.000Z',
          },
        ],
        deps,
      ),
    )

    const actor: AuditActorContext = {
      tenantId: t.id,
      appUserId: idGen.newId(),
      outletIds: null,
      permissions: new Set(['audit.view']),
    }

    const found = await listAudit(actor, { search: 'es teh' })
    expect(found.total).toBe(1)
    expect(found.rows.map((r) => r.entityLabel)).toEqual(['Es Teh Manis'])

    const pct = await listAudit(actor, { search: '%' })
    expect(pct.total).toBe(1)
    expect(pct.rows.map((r) => r.entityLabel)).toEqual(['Diskon 50%'])
  })

  it('5, 6 & 7. filters by entityGroup, riskOnly, and record history', async () => {
    const t = await createTestTenant(uniqueSlug('audflt'))
    const deps = makeDeps()
    const productA = idGen.newId()
    const productB = idGen.newId()
    const skuA = idGen.newId()

    await withTestTenant(t.id, (tx) =>
      appendAuditBatch(
        tx,
        [
          {
            action: 'price.changed',
            entityType: 'price_entry',
            entityId: idGen.newId(),
            occurredAt: '2026-11-19T10:00:00.000Z',
          },
          {
            action: 'sale.void',
            entityType: 'sale',
            entityId: idGen.newId(),
            occurredAt: '2026-11-19T10:00:01.000Z',
          },
          {
            action: 'sku.updated',
            entityType: 'sku',
            entityId: skuA,
            rootEntityType: 'product',
            rootEntityId: productA,
            occurredAt: '2026-11-19T10:00:02.000Z',
          },
          {
            action: 'product.updated',
            entityType: 'product',
            entityId: productA,
            occurredAt: '2026-11-19T10:00:03.000Z',
          },
          {
            action: 'product.updated',
            entityType: 'product',
            entityId: productB,
            occurredAt: '2026-11-19T10:00:04.000Z',
          },
        ],
        deps,
      ),
    )

    const actor: AuditActorContext = {
      tenantId: t.id,
      appUserId: idGen.newId(),
      outletIds: null,
      permissions: new Set(['audit.view']),
    }

    const catalogOnly = await listAudit(actor, { entityGroup: 'CATALOG' })
    expect(catalogOnly.rows.map((r) => r.action)).not.toContain('sale.void')
    expect(catalogOnly.rows.some((r) => r.action === 'price.changed')).toBe(true)

    const riskyOnly = await listAudit(actor, { riskOnly: true })
    expect(riskyOnly.rows.length).toBeGreaterThan(0)
    for (const row of riskyOnly.rows) {
      expect(HIGH_RISK_ACTIONS).toContain(row.action)
    }

    const history = await listAudit(actor, {
      historyEntityType: 'product',
      historyEntityId: productA,
    })
    expect(history.total).toBe(2)
    expect(history.rows.map((r) => r.action)).toEqual(['product.updated', 'sku.updated'])
  })

  it('8, 9 & 10. masks ipTrunc, uaFamily, and operatorId without audit.view_sensitive while preserving actorKind', async () => {
    const t = await createTestTenant(uniqueSlug('audmsk'))
    const deps = makeDeps()

    await withTestTenant(t.id, (tx) =>
      appendAudit(
        tx,
        {
          action: 'tenant.renamed',
          entityType: 'tenant',
          entityId: t.id,
          actorUserId: null,
          ipTrunc: '203.0.113.0/24',
          uaFamily: 'Chrome',
          afterData: { operatorId: 'x', name: 'a' },
          occurredAt: '2026-11-19T10:00:00.000Z',
        },
        deps,
      ),
    )

    const plainViewer: AuditActorContext = {
      tenantId: t.id,
      appUserId: idGen.newId(),
      outletIds: null,
      permissions: new Set(['audit.view']),
    }
    const sensitiveViewer: AuditActorContext = {
      tenantId: t.id,
      appUserId: idGen.newId(),
      outletIds: null,
      permissions: new Set(['audit.view', 'audit.view_sensitive']),
    }

    const plainPage = await listAudit(plainViewer)
    expect(plainPage.rows[0]).toMatchObject({
      ipTrunc: null,
      uaFamily: null,
      afterData: { name: 'a' },
      actorKind: 'PLATFORM',
    })

    const sensPage = await listAudit(sensitiveViewer)
    expect(sensPage.rows[0]).toMatchObject({
      ipTrunc: '203.0.113.0/24',
      uaFamily: 'Chrome',
      afterData: { operatorId: 'x', name: 'a' },
      actorKind: 'PLATFORM',
    })
  })

  it('11 & 12. returns empty for empty outlet scope and honors ISO instant date bounds', async () => {
    const t = await createTestTenant(uniqueSlug('audiso'))
    const deps = makeDeps()

    await withTestTenant(t.id, (tx) =>
      appendAuditBatch(
        tx,
        [
          {
            action: 'product.created',
            entityType: 'product',
            entityLabel: 'Before',
            occurredAt: '2026-11-19T09:59:59.000Z',
          },
          {
            action: 'product.created',
            entityType: 'product',
            entityLabel: 'Inside',
            occurredAt: '2026-11-19T10:30:00.000Z',
          },
          {
            action: 'product.created',
            entityType: 'product',
            entityLabel: 'After',
            occurredAt: '2026-11-19T11:00:01.000Z',
          },
        ],
        deps,
      ),
    )

    const emptyScopeActor: AuditActorContext = {
      tenantId: t.id,
      appUserId: idGen.newId(),
      outletIds: [],
      permissions: new Set(['audit.view']),
    }
    expect(await listAudit(emptyScopeActor)).toEqual({ rows: [], total: 0, nextCursor: null, offset: 0 })

    const wideActor: AuditActorContext = {
      tenantId: t.id,
      appUserId: idGen.newId(),
      outletIds: null,
      permissions: new Set(['audit.view']),
    }
    const filtered = await listAudit(wideActor, {
      fromDate: '2026-11-19T10:00:00.000Z',
      toDate: '2026-11-19T11:00:00.000Z',
    })
    expect(filtered.total).toBe(1)
    expect(filtered.rows.map((r) => r.entityLabel)).toEqual(['Inside'])
  })

  it('listAuditFilterOptions scopes outlets and returns only actors present in audit_log', async () => {
    const slug = uniqueSlug('audopt')
    const created = await createTenant(testOp, {
      name: `AudOpt ${slug}`,
      slug,
      ownerEmail: `owner-${slug}@example.test`,
      ownerDisplayName: 'Aktif Owner',
    })
    const ownerUserId = created.ownerInvite.appUserId
    const ownerIdentity: IdentityAuthActor = {
      tenantId: created.tenantId,
      tenantSlug: slug,
      authOrgId: 'org-audopt',
      appUserId: ownerUserId,
      outletIds: null,
      permissions: new Set(PERMISSION_CODES),
    }

    const le = await createLegalEntity(ownerIdentity, { name: 'PT Opt', npwp: null, isPkp: false })
    const outA = await createOutlet(ownerIdentity, {
      legalEntityId: le.id,
      code: 'OA',
      name: 'Outlet Alpha',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'INCLUSIVE',
      taxProfile: 'NONE',
    })
    const outB = await createOutlet(ownerIdentity, {
      legalEntityId: le.id,
      code: 'OB',
      name: 'Outlet Beta',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'INCLUSIVE',
      taxProfile: 'NONE',
    })

    const idleUserId = idGen.newId()
    await withTenant(created.tenantId, async (tx) => {
      await tx.execute(
        `WITH next_v AS (
           UPDATE tenant_sync SET version = version + 1, updated_at = now()
           WHERE tenant_id = '${created.tenantId}'
           RETURNING version
         )
         INSERT INTO app_user (id, tenant_id, display_name, version)
         SELECT '${idleUserId}', '${created.tenantId}', 'Idle User', version FROM next_v`,
      )
      await appendAudit(
        tx,
        {
          action: 'product.created',
          entityType: 'product',
          entityId: idGen.newId(),
          actorUserId: ownerUserId,
          outletId: outA.id,
          occurredAt: '2026-11-20T05:00:00.000Z',
        },
        makeDeps(),
      )
    })

    // Two more actors: one who only acted in outlet Beta, one who only wrote a tenant-level row.
    const betaUserId = idGen.newId()
    const tenantLevelUserId = idGen.newId()
    await withTenant(created.tenantId, async (tx) => {
      for (const [id, name] of [
        [betaUserId, 'Beta Actor'],
        [tenantLevelUserId, 'Tenant Actor'],
      ] as const) {
        await tx.execute(
          `WITH next_v AS (
             UPDATE tenant_sync SET version = version + 1, updated_at = now()
             WHERE tenant_id = '${created.tenantId}'
             RETURNING version
           )
           INSERT INTO app_user (id, tenant_id, display_name, version)
           SELECT '${id}', '${created.tenantId}', '${name}', version FROM next_v`,
        )
      }
      await appendAudit(
        tx,
        {
          action: 'product.created',
          entityType: 'product',
          entityId: idGen.newId(),
          actorUserId: betaUserId,
          outletId: outB.id,
          occurredAt: '2026-11-20T06:00:00.000Z',
        },
        makeDeps(),
      )
      await appendAudit(
        tx,
        {
          action: 'role.created',
          entityType: 'role',
          entityId: idGen.newId(),
          actorUserId: tenantLevelUserId,
          occurredAt: '2026-11-20T07:00:00.000Z',
        },
        makeDeps(),
      )
    })

    const allOpts = await listAuditFilterOptions(ownerIdentity)
    expect(allOpts.outlets).toEqual([
      { id: outA.id.toLowerCase(), name: 'Outlet Alpha', isActive: true },
      { id: outB.id.toLowerCase(), name: 'Outlet Beta', isActive: true },
    ])
    expect(allOpts.actors.map((a) => a.id).sort()).toEqual(
      [ownerUserId, betaUserId, tenantLevelUserId].map((id) => id.toLowerCase()).sort(),
    )

    const scopedOpts = await listAuditFilterOptions({
      ...ownerIdentity,
      outletIds: [outA.id.toLowerCase()],
    })
    expect(scopedOpts.outlets).toEqual([
      { id: outA.id.toLowerCase(), name: 'Outlet Alpha', isActive: true },
    ])

    // Outlet-limited viewers do not learn who acted only in other outlets.
    expect(scopedOpts.actors.map((a) => a.id).sort()).toEqual(
      [ownerUserId, tenantLevelUserId].map((id) => id.toLowerCase()).sort(),
    )

    // An empty scope sees nothing, like listAudit.
    expect(await listAuditFilterOptions({ ...ownerIdentity, outletIds: [] })).toEqual({
      actors: [],
      outlets: [],
    })
  })
})
