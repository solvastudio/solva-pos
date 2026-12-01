import { afterAll, describe, expect, it } from 'vitest'
import { closePools } from '~/server/db'
import { appClient, ownerClient, withClient } from './helpers/db'
import { createTestTenant, uniqueSlug } from './helpers/tenants'

describe('tenant.business_type column', () => {
  afterAll(async () => {
    await closePools()
  })

  it('defaults to BOTH for a tenant inserted without it', async () => {
    const t = await createTestTenant(uniqueSlug('bt-default'))
    const rows = await withClient(ownerClient, (client) =>
      client.query<{ business_type: string }>('SELECT business_type FROM tenant WHERE id = $1', [
        t.id,
      ]),
    )
    expect(rows.rows[0]!.business_type).toBe('BOTH')
  })

  it('rejects a value outside FNB, RETAIL and BOTH', async () => {
    const t = await createTestTenant(uniqueSlug('bt-check'))
    await withClient(ownerClient, async (client) => {
      await client.query('BEGIN')
      try {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [t.id])
        await expect(
          client.query("UPDATE tenant SET business_type = 'SHOP' WHERE id = $1", [t.id]),
        ).rejects.toMatchObject({ code: '23514' })
      } finally {
        await client.query('ROLLBACK')
      }
    })
  })

  it('returns business_type from list_tenants_for_platform()', async () => {
    const t = await createTestTenant(uniqueSlug('bt-list'))
    await withClient(appClient, async (client) => {
      const res = await client.query<{ id: string; business_type: string }>(
        'SELECT id, business_type FROM list_tenants_for_platform()',
      )
      const row = res.rows.find((r) => r.id === t.id)
      expect(row?.business_type).toBe('BOTH')
    })
  })
})
