import { webcrypto } from 'node:crypto'
import { hashPassword } from 'better-auth/crypto'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/modules/audit/public', async (importOriginal) => {
  const orig = await importOriginal<typeof import('~/modules/audit/public')>()
  return {
    ...orig,
    appendAudit: vi.fn().mockRejectedValue(new Error('boom')),
  }
})

import { createIdGenerator } from '~/lib/kernel'
import * as authFactory from '~/server/auth/auth-factory'
import { resetLoginAuditForTests } from '~/server/auth/login-audit'
import { handleAuthRoute } from '~/server/auth/login-handler'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import {
  __setLoginLimiterClockForTests,
  resetLoginLimiterForTests,
} from '~/server/auth/rate-limit/login-limiter'
import { closePools } from '~/server/db'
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

async function setupTenantWithUser(slug: string, email: string, password: string) {
  const tenant = await createTestTenant(slug, `Fail ${slug}`)
  const authOrgId = testIdGen.newId()
  const authUserId = testIdGen.newId()
  const appUserId = testIdGen.newId()
  const roleId = testIdGen.newId()
  const passwordHash = await hashPassword(password)

  await withClient(ownerClient, async (client) => {
    await client.query('BEGIN')
    try {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.id])
      await client.query(
        'INSERT INTO organization (id, name, slug, created_at) VALUES ($1, $2, $3, now())',
        [authOrgId, `Fail ${slug}`, slug],
      )
      await client.query('UPDATE tenant SET auth_org_id = $1 WHERE id = $2', [authOrgId, tenant.id])
      await client.query(
        'INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at) VALUES ($1, $2, $3, true, now(), now())',
        [authUserId, 'Fail User', email.toLowerCase()],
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
         VALUES ($1, $2, $3, 'Fail User', true, 'ACTIVE', $4)`,
        [tenant.id, appUserId, authUserId, version],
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
}

describe('auth audit best-effort isolation', () => {
  beforeEach(() => {
    resetEnvForTests()
    resetLimitersForTests()
    resetLoginLimiterForTests()
    resetLoginAuditForTests()
    __setLoginLimiterClockForTests(() => 1_760_600_000_000)
    authFactory.__resetAuthInstancesForTests()
  })

  afterAll(async () => {
    resetEnvForTests()
    await closePools()
  })

  it('returns 200 on login even when appendAudit throws', async () => {
    const slug = uniqueSlug('audfail')
    const email = `${slug}@example.test`
    const password = 'ValidPassword123!'
    await setupTenantWithUser(slug, email, password)

    const res = await handleAuthRoute(
      new Request(`http://localhost:3000/${slug}/admin/api/auth/sign-in/email`, {
        method: 'POST',
        headers: {
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ email, password }),
      }),
      slug,
      { minLoginDelayMs: 0, nowMs: () => 1_760_600_000_000 },
    )
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ ok: true })
    await new Promise((r) => setTimeout(r, 150))
  })
})
