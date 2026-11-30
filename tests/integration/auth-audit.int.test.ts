vi.mock('~/modules/identity/public', async (importOriginal) => {
  const orig = await importOriginal<typeof import('~/modules/identity/public')>()
  return { ...orig, resolveLoginAuditSubject: vi.fn(orig.resolveLoginAuditSubject) }
})

import { webcrypto } from 'node:crypto'
import { hashPassword } from 'better-auth/crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import { listAudit, verifyTenantAuditChain } from '~/modules/audit/public'
import { resolveLoginAuditSubject } from '~/modules/identity/public'
import * as authFactory from '~/server/auth/auth-factory'
import { resetLoginAuditForTests } from '~/server/auth/login-audit'
import { handleAuthRoute } from '~/server/auth/login-handler'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import {
  __setLoginLimiterClockForTests,
  resetLoginLimiterForTests,
} from '~/server/auth/rate-limit/login-limiter'
import { closePools, withTenantReadOnly } from '~/server/db'
import { resetEnvForTests } from '~/server/env'
import { ownerClient, withClient } from './helpers/db'
import { createTestTenant, uniqueSlug } from './helpers/tenants'

const testIdGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

async function setupTenantWithUser(
  slug: string,
  email: string,
  password: string,
  opts: { isActive?: boolean; displayName?: string } = {},
): Promise<{ tenantId: string; authOrgId: string; authUserId: string; appUserId: string }> {
  const tenant = await createTestTenant(slug, `AuthAud ${slug}`)
  const authOrgId = testIdGen.newId()
  const authUserId = testIdGen.newId()
  const appUserId = testIdGen.newId()
  const roleId = testIdGen.newId()
  const displayName = opts.displayName ?? 'Rina Audit'
  const isActive = opts.isActive ?? true
  const passwordHash = await hashPassword(password)

  await withClient(ownerClient, async (client) => {
    await client.query('BEGIN')
    try {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.id])
      await client.query(
        'INSERT INTO organization (id, name, slug, created_at) VALUES ($1, $2, $3, now())',
        [authOrgId, `AuthAud ${slug}`, slug],
      )
      await client.query('UPDATE tenant SET auth_org_id = $1 WHERE id = $2', [authOrgId, tenant.id])

      await client.query(
        'INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at) VALUES ($1, $2, $3, true, now(), now())',
        [authUserId, displayName, email.toLowerCase()],
      )
      await client.query(
        'INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, now(), now())',
        [testIdGen.newId(), authUserId, 'credential', authUserId, passwordHash],
      )
      await client.query(
        'INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ($1, $2, $3, $4, now())',
        [testIdGen.newId(), authOrgId, authUserId, 'owner'],
      )

      const syncRes = await client.query<{ version: unknown }>(
        'UPDATE tenant_sync SET version = version + 1, updated_at = now() WHERE tenant_id = $1 RETURNING version',
        [tenant.id],
      )
      const version = Number(syncRes.rows[0]!.version)

      await client.query(
        `INSERT INTO role (tenant_id, id, code, name, is_system, discount_limit_pct, version)
         VALUES ($1, $2, 'OWNER', 'Owner', true, 100, $3)`,
        [tenant.id, roleId, version],
      )
      await client.query(
        `INSERT INTO app_user (tenant_id, id, auth_user_id, display_name, is_active, membership_status, version)
         VALUES ($1, $2, $3, $4, $5, 'ACTIVE', $6)`,
        [tenant.id, appUserId, authUserId, displayName, isActive, version],
      )
      await client.query(
        `INSERT INTO user_outlet (tenant_id, id, user_id, outlet_id, role_id, version)
         VALUES ($1, $2, $3, NULL, $4, $5)`,
        [tenant.id, testIdGen.newId(), appUserId, roleId, version],
      )
      await client.query('COMMIT')
    } catch (err) {
      await client.query('ROLLBACK')
      throw err
    }
  })

  return { tenantId: tenant.id, authOrgId, authUserId, appUserId }
}

function cookieHeader(res: Response): string {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie
  const list = typeof getSetCookie === 'function' ? getSetCookie.call(res.headers) : []
  return list.map((c) => c.split(';')[0]!).join('; ')
}

function postAuth(
  slug: string,
  subpath: string,
  body: Record<string, unknown>,
  opts: { nowMs?: () => number; cookie?: string } = {},
) {
  return handleAuthRoute(
    new Request(`http://localhost:3000/${slug}/admin/api/auth${subpath}`, {
      method: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        ...(opts.cookie ? { cookie: opts.cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
    slug,
    { minLoginDelayMs: 0, ...(opts.nowMs ? { nowMs: opts.nowMs } : {}) },
  )
}

async function waitForAudit(tenantId: string, action: string, count: number, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const rows = await withTenantReadOnly(tenantId, async (tx) => {
      const res = await tx.execute(
        sql`SELECT * FROM audit_log WHERE action = ${action} ORDER BY chain_seq`,
      )
      return res.rows as Array<Record<string, unknown>>
    })
    if (rows.length >= count || Date.now() > deadline) return rows
    await new Promise((r) => setTimeout(r, 50))
  }
}

describe('auth audit logging (BR-AUD-007)', () => {
  let clock = 1_760_500_000_000

  beforeEach(() => {
    clock = 1_760_500_000_000
    resetEnvForTests()
    resetLimitersForTests()
    resetLoginLimiterForTests()
    resetLoginAuditForTests()
    __setLoginLimiterClockForTests(() => clock)
    authFactory.__resetAuthInstancesForTests()
  })

  afterAll(async () => {
    resetEnvForTests()
    await closePools()
  })

  it('resolves active members only and returns null for unknown, cross-tenant, or inactive users', async () => {
    const slugA = uniqueSlug('audsub-a')
    const slugB = uniqueSlug('audsub-b')
    const emailA = `a-${slugA}@example.test`
    const emailB = `b-${slugB}@example.test`
    const inactiveEmail = `inact-${slugA}@example.test`
    const subA = await setupTenantWithUser(slugA, emailA, 'StrongPass123!', {
      displayName: 'Aktif A',
    })
    await setupTenantWithUser(slugB, emailB, 'StrongPass123!', { displayName: 'Member B' })
    const inact = await setupTenantWithUser(uniqueSlug('audsub-i'), inactiveEmail, 'StrongPass123!', {
      isActive: false,
      displayName: 'Inactive',
    })

    await expect(
      resolveLoginAuditSubject(subA.tenantId, subA.authOrgId, { email: emailA }),
    ).resolves.toEqual({ appUserId: subA.appUserId, displayName: 'Aktif A' })

    await expect(
      resolveLoginAuditSubject(subA.tenantId, subA.authOrgId, { authUserId: subA.authUserId }),
    ).resolves.toEqual({ appUserId: subA.appUserId, displayName: 'Aktif A' })

    await expect(
      resolveLoginAuditSubject(subA.tenantId, subA.authOrgId, { email: 'unknown@example.test' }),
    ).resolves.toBeNull()

    await expect(
      resolveLoginAuditSubject(subA.tenantId, subA.authOrgId, { email: emailB }),
    ).resolves.toBeNull()

    await expect(
      resolveLoginAuditSubject(inact.tenantId, inact.authOrgId, { email: inactiveEmail }),
    ).resolves.toBeNull()
  })

  it('1, 10, 11, 13 & 14. audits login_succeeded, logout, password_changed, groups/risk, and preserves hash chain', async () => {
    const slug = uniqueSlug('audauth1')
    const email = `${slug}@example.test`
    const pw1 = 'InitialPassword123!'
    const pw2 = 'RotatedPassword456!'
    const { tenantId, appUserId } = await setupTenantWithUser(slug, email, pw1, {
      displayName: 'Sari Owner',
    })

    const loginRes = await postAuth(slug, '/sign-in/email', { email, password: pw1 }, { nowMs: () => clock })
    expect(loginRes.status).toBe(200)
    const cookie = cookieHeader(loginRes)
    expect(cookie.length).toBeGreaterThan(0)

    const loginRows = await waitForAudit(tenantId, 'auth.login_succeeded', 1)
    expect(loginRows).toHaveLength(1)
    expect(loginRows[0]).toMatchObject({
      entity_type: 'app_user',
      entity_id: appUserId,
      actor_user_id: appUserId,
      entity_label: 'Sari Owner',
      channel: 'ADMIN',
    })

    const pwRes = await postAuth(
      slug,
      '/change-password',
      { currentPassword: pw1, newPassword: pw2 },
      { cookie },
    )
    expect(pwRes.status).toBe(200)
    const pwRows = await waitForAudit(tenantId, 'auth.password_changed', 1)
    expect(pwRows).toHaveLength(1)
    expect(pwRows[0]!.actor_user_id).toBe(appUserId)

    const rotatedCookie = cookieHeader(pwRes) || cookie
    const outRes = await postAuth(slug, '/sign-out', {}, { cookie: rotatedCookie })
    expect(outRes.status).toBe(200)
    const outRows = await waitForAudit(tenantId, 'auth.logout', 1)
    expect(outRows).toHaveLength(1)
    expect(outRows[0]!.actor_user_id).toBe(appUserId)

    const page = await listAudit({
      tenantId,
      appUserId,
      outletIds: null,
      permissions: new Set(['audit.view']),
    })
    const byAction = new Map(page.rows.map((r) => [r.action, r]))
    expect(byAction.get('auth.login_succeeded')?.group).toBe('SECURITY')
    expect(byAction.get('auth.login_succeeded')?.risk).toBe('NORMAL')
    expect(byAction.get('auth.logout')?.group).toBe('SECURITY')
    expect(byAction.get('auth.logout')?.risk).toBe('NORMAL')
    expect(byAction.get('auth.password_changed')?.group).toBe('SECURITY')
    expect(byAction.get('auth.password_changed')?.risk).toBe('NORMAL')

    const verify = await verifyTenantAuditChain({
      tenantId,
      appUserId,
      outletIds: null,
      permissions: new Set(['audit.view']),
    })
    expect(verify.ok).toBe(true)
  })

  it('2-6 & 13-14. audits login_blocked and login_failed_burst once per 15m window, then resets in next window', async () => {
    const slug = uniqueSlug('audauth2')
    const email = `${slug}@example.test`
    const pw = 'CorrectPass123!'
    const { tenantId, appUserId } = await setupTenantWithUser(slug, email, pw, {
      displayName: 'Budi',
    })
    const lookups = vi.mocked(resolveLoginAuditSubject)
    lookups.mockClear()

    // 4 failures -> no burst yet
    for (let i = 0; i < 4; i += 1) {
      const r = await postAuth(slug, '/sign-in/email', { email, password: 'Wrong' }, { nowMs: () => clock })
      expect(r.status).toBe(401)
      clock += 1000
    }
    await new Promise((r) => setTimeout(r, 150))
    expect(await waitForAudit(tenantId, 'auth.login_failed_burst', 1, 200)).toHaveLength(0)
    // Four plain failures never touch the database for audit purposes.
    expect(lookups).not.toHaveBeenCalled()

    // 5th attempt hits limiter delay (429) -> one auth.login_blocked; 6th attempt -> still one
    expect(
      (await postAuth(slug, '/sign-in/email', { email, password: 'Wrong' }, { nowMs: () => clock })).status,
    ).toBe(429)
    const blocked1 = await waitForAudit(tenantId, 'auth.login_blocked', 1)
    expect(blocked1).toHaveLength(1)
    expect(blocked1[0]!.actor_user_id).toBeNull()

    expect(
      (await postAuth(slug, '/sign-in/email', { email, password: 'Wrong' }, { nowMs: () => clock })).status,
    ).toBe(429)
    await new Promise((r) => setTimeout(r, 150))
    expect(await waitForAudit(tenantId, 'auth.login_blocked', 2, 200)).toHaveLength(1)
    // Two blocked attempts in the same window cost one lookup, not two.
    expect(lookups).toHaveBeenCalledTimes(1)

    // Advance 40s (past 30s delay), trigger 5th credential failure -> auth.login_failed_burst
    clock += 40_000
    expect(
      (await postAuth(slug, '/sign-in/email', { email, password: 'Wrong' }, { nowMs: () => clock })).status,
    ).toBe(401)
    const burst1 = await waitForAudit(tenantId, 'auth.login_failed_burst', 1)
    expect(burst1).toHaveLength(1)
    expect(burst1[0]!.actor_user_id).toBeNull()
    expect(burst1[0]!.after_data).toEqual({ failures: 5, windowMinutes: 15 })
    // The 5th failure is the only other lookup in this window.
    expect(lookups).toHaveBeenCalledTimes(2)

    // Advance past 60s delay & do 6th credential failure -> no second burst in same 15m window
    clock += 70_000
    expect(
      (await postAuth(slug, '/sign-in/email', { email, password: 'Wrong' }, { nowMs: () => clock })).status,
    ).toBe(401)
    await new Promise((r) => setTimeout(r, 150))
    expect(await waitForAudit(tenantId, 'auth.login_failed_burst', 2, 200)).toHaveLength(1)

    // Advance past 15m window + account reset window; run 5 failures (waiting out delays between retries)
    clock += 16 * 60_000
    for (let i = 0; i < 5; i += 1) {
      const res = await postAuth(slug, '/sign-in/email', { email, password: 'Wrong' }, { nowMs: () => clock })
      expect(res.status).toBe(401)
      clock += 130_000
    }
    const burst2 = await waitForAudit(tenantId, 'auth.login_failed_burst', 2)
    expect(burst2).toHaveLength(2)

    const page = await listAudit({
      tenantId,
      appUserId,
      outletIds: null,
      permissions: new Set(['audit.view']),
    })
    for (const r of page.rows.filter(
      (row) => row.action === 'auth.login_failed_burst' || row.action === 'auth.login_blocked',
    )) {
      expect(r.group).toBe('SECURITY')
      expect(r.risk).toBe('HIGH')
    }
    expect((await verifyTenantAuditChain({ tenantId, appUserId, outletIds: null, permissions: new Set(['audit.view']) })).ok).toBe(true)
  })

  it('7, 8 & 9. ignores unknown/non-member failed logins and resets burst counter on successful login', async () => {
    const slugA = uniqueSlug('audauth3a')
    const slugB = uniqueSlug('audauth3b')
    const emailA = `${slugA}@example.test`
    const emailB = `${slugB}@example.test`
    const pw = 'StrongPass123!'
    const { tenantId } = await setupTenantWithUser(slugA, emailA, pw)
    await setupTenantWithUser(slugB, emailB, pw)

    // Unknown email & non-member email on slugA -> zero audit rows in tenant A
    for (let i = 0; i < 5; i += 1) {
      await postAuth(slugA, '/sign-in/email', { email: `ghost-${slugA}@example.test`, password: 'Bad' }, { nowMs: () => clock })
      await postAuth(slugA, '/sign-in/email', { email: emailB, password: 'Bad' }, { nowMs: () => clock })
      clock += 70_000
    }
    await new Promise((r) => setTimeout(r, 150))
    const authRows = await withTenantReadOnly(tenantId, async (tx) => {
      const res = await tx.execute(sql`SELECT action FROM audit_log WHERE action LIKE 'auth.%'`)
      return res.rows
    })
    expect(authRows).toHaveLength(0)

    // 3 failures -> 1 success (resets failure count) -> 4 failures => no burst
    for (let i = 0; i < 3; i += 1) {
      expect((await postAuth(slugA, '/sign-in/email', { email: emailA, password: 'Bad' }, { nowMs: () => clock })).status).toBe(401)
      clock += 1000
    }
    expect((await postAuth(slugA, '/sign-in/email', { email: emailA, password: pw }, { nowMs: () => clock })).status).toBe(200)
    await waitForAudit(tenantId, 'auth.login_succeeded', 1)

    for (let i = 0; i < 4; i += 1) {
      expect((await postAuth(slugA, '/sign-in/email', { email: emailA, password: 'Bad' }, { nowMs: () => clock })).status).toBe(401)
      clock += 1000
    }
    await new Promise((r) => setTimeout(r, 150))
    expect(await waitForAudit(tenantId, 'auth.login_failed_burst', 1, 200)).toHaveLength(0)
  })
})
