import { sql } from 'drizzle-orm'
import { webcrypto } from 'node:crypto'
import { hashPassword } from 'better-auth/crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import { seedDefaultUoms } from '~/modules/catalog/public'
import type * as CatalogPublic from '~/modules/catalog/public'
import { createLegalEntity, createOutlet, createRegister } from '~/modules/identity/public'
import { __resetAuthInstancesForTests } from '~/server/auth/auth-factory'
import { __resetPlatformAuthForTests } from '~/server/auth/platform-auth'
import { handlePlatformApi } from '~/server/auth/platform-handler'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { resetLoginLimiterForTests } from '~/server/auth/rate-limit/login-limiter'
import { closePools } from '~/server/db'
import { ownerClient, withClient } from './helpers/db'
import { bootstrapIdentityTenant } from './helpers/identity-actor'
import { uniqueSlug, withTestTenant } from './helpers/tenants'

vi.mock('~/modules/catalog/public', async (importOriginal) => {
  const actual = await importOriginal<typeof CatalogPublic>()
  return { ...actual, seedDefaultUoms: vi.fn(actual.seedDefaultUoms) }
})

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const ORIGIN = 'http://localhost:3000'
const PASSWORD = 'OperatorPassword123!'

async function seedOperator(email: string): Promise<void> {
  const userId = idGen.newId()
  const passwordHash = await hashPassword(PASSWORD)
  await withClient(ownerClient, async (client) => {
    await client.query('BEGIN')
    try {
      await client.query(
        'INSERT INTO platform_user (id, name, email, email_verified, created_at, updated_at) VALUES ($1, $2, $3, true, now(), now())',
        [userId, 'Operator', email],
      )
      await client.query(
        'INSERT INTO platform_account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, now(), now())',
        [idGen.newId(), userId, 'credential', userId, passwordHash],
      )
      await client.query('COMMIT')
    } catch (err) {
      await client.query('ROLLBACK')
      throw err
    }
  })
}

let cookie = ''

function post(path: string, body: unknown): Promise<Response> {
  return handlePlatformApi(
    new Request(`${ORIGIN}/platform/api${path}`, {
      method: 'POST',
      headers: {
        Host: 'localhost:3000',
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        Cookie: cookie,
      },
      body: JSON.stringify(body),
    }),
  )
}

describe('platform API: tenant business type', () => {
  beforeAll(async () => {
    __resetPlatformAuthForTests()
    __resetAuthInstancesForTests()
    resetLimitersForTests()
    resetLoginLimiterForTests()
    const email = `op-${uniqueSlug('pbt')}@example.test`
    await seedOperator(email)
    const login = await handlePlatformApi(
      new Request(`${ORIGIN}/platform/api/auth/login`, {
        method: 'POST',
        headers: { Host: 'localhost:3000', Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: PASSWORD }),
      }),
      { minLoginDelayMs: 0 },
    )
    expect(login.status).toBe(200)
    const session = login.headers
      .getSetCookie()
      .find((c) => c.startsWith('solva_platform.session_token='))
    cookie = session!.split(';')[0]!
  })

  afterAll(async () => {
    await closePools()
  })

  it('requires the type on create and rejects an unknown one', async () => {
    const base = (slug: string) => ({
      name: 'Api Shop',
      slug,
      ownerEmail: `o-${slug}@example.test`,
      ownerDisplayName: 'Owner',
    })

    expect((await post('/tenants', base(uniqueSlug('pbt-a')))).status).toBe(400)
    expect(
      (await post('/tenants', { ...base(uniqueSlug('pbt-b')), businessType: 'SHOP' })).status,
    ).toBe(400)

    const ok = await post('/tenants', { ...base(uniqueSlug('pbt-c')), businessType: 'RETAIL' })
    expect(ok.status).toBe(201)
    const { tenantId } = (await ok.json()) as { tenantId: string }
    const units = await withTestTenant(tenantId, (tx) =>
      tx.execute(sql`SELECT code FROM uom WHERE tenant_id = ${tenantId}::uuid`),
    )
    expect(units.rows).toHaveLength(8)
  })

  it('still returns the owner code when the default units cannot be added (EC-226)', async () => {
    vi.mocked(seedDefaultUoms).mockRejectedValueOnce(new Error('boom'))
    const slug = uniqueSlug('pbt-d')

    const res = await post('/tenants', {
      name: 'Api Shop',
      slug,
      ownerEmail: `o-${slug}@example.test`,
      ownerDisplayName: 'Owner',
      businessType: 'RETAIL',
    })

    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ ownerInvite: { code: expect.any(String) } })
  })

  it('answers 409 with the blocking counts and 400 for an unknown type', async () => {
    const f = await bootstrapIdentityTenant(uniqueSlug('pbt-block'))
    const le = await createLegalEntity(f.actor, { name: 'PT Api', isPkp: false })
    const outlet = await createOutlet(f.actor, {
      legalEntityId: le.id,
      code: 'OUT01',
      name: 'Outlet 01',
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'INCLUSIVE',
    })
    await createRegister(f.actor, {
      outletId: outlet.id,
      code: 'WTR01',
      name: 'Waiter 1',
      registerType: 'WAITER',
      invoicePrefix: null,
    })

    const blocked = await post(`/tenants/${f.tenantId}/business-type`, { businessType: 'RETAIL' })
    expect(blocked.status).toBe(409)
    expect(await blocked.json()).toEqual({
      error: { code: 'BUSINESS_TYPE_BLOCKED', openBills: 0, activeWaiterRegisters: 1 },
    })

    expect(
      (await post(`/tenants/${f.tenantId}/business-type`, { businessType: 'SHOP' })).status,
    ).toBe(400)

    const moved = await post(`/tenants/${f.tenantId}/business-type`, { businessType: 'FNB' })
    expect(moved.status).toBe(200)
    expect(((await moved.json()) as { tenant: { businessType: string } }).tenant.businessType).toBe(
      'FNB',
    )
  })
})
