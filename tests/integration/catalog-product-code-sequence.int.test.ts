import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { closePools } from '~/server/db'
import { createTestTenant, uniqueSlug, withTestTenant } from './helpers/tenants'

describe('product_code_sequence schema (BR-CAT-049)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('rejects a prefix that is not 1-4 uppercase letters or digits', async () => {
    const t = await createTestTenant(uniqueSlug('pcs-prefix'))

    await expect(
      withTestTenant(t.id, async (tx) => {
        await tx.execute(
          sql`INSERT INTO product_code_sequence (tenant_id, prefix, last_value) VALUES (${t.id}::uuid, 'kopi', 1)`,
        )
      }),
    ).rejects.toMatchObject({ cause: { code: '23514' } })

    await expect(
      withTestTenant(t.id, async (tx) => {
        await tx.execute(
          sql`INSERT INTO product_code_sequence (tenant_id, prefix, last_value) VALUES (${t.id}::uuid, 'TOOLONG', 1)`,
        )
      }),
    ).rejects.toMatchObject({ cause: { code: '23514' } })
  })

  it('enforces the value range', async () => {
    const t = await createTestTenant(uniqueSlug('pcs-range'))

    await expect(
      withTestTenant(t.id, async (tx) => {
        await tx.execute(
          sql`INSERT INTO product_code_sequence (tenant_id, prefix, last_value) VALUES (${t.id}::uuid, 'KOPI', 10000000000)`,
        )
      }),
    ).rejects.toMatchObject({ cause: { code: '23514' } })
  })

  it('allows one row per tenant and prefix', async () => {
    const t = await createTestTenant(uniqueSlug('pcs-pk'))

    await withTestTenant(t.id, async (tx) => {
      await tx.execute(
        sql`INSERT INTO product_code_sequence (tenant_id, prefix, last_value) VALUES (${t.id}::uuid, 'KOPI', 1)`,
      )
      await tx.execute(
        sql`INSERT INTO product_code_sequence (tenant_id, prefix, last_value) VALUES (${t.id}::uuid, 'TEH', 1)`,
      )
    })

    await expect(
      withTestTenant(t.id, async (tx) => {
        await tx.execute(
          sql`INSERT INTO product_code_sequence (tenant_id, prefix, last_value) VALUES (${t.id}::uuid, 'KOPI', 2)`,
        )
      }),
    ).rejects.toMatchObject({ cause: { code: '23505' } })
  })

  it('isolates rows per tenant (RLS)', async () => {
    const a = await createTestTenant(uniqueSlug('pcs-a'))
    const b = await createTestTenant(uniqueSlug('pcs-b'))

    await withTestTenant(a.id, async (tx) => {
      await tx.execute(
        sql`INSERT INTO product_code_sequence (tenant_id, prefix, last_value) VALUES (${a.id}::uuid, 'KOPI', 3)`,
      )
    })

    const seenByB = await withTestTenant(b.id, async (tx) => {
      const res = await tx.execute(sql`SELECT prefix FROM product_code_sequence`)
      return res.rows
    })
    expect(seenByB).toHaveLength(0)

    const seenByA = await withTestTenant(a.id, async (tx) => {
      const res = await tx.execute(sql`SELECT prefix FROM product_code_sequence`)
      return res.rows
    })
    expect(seenByA).toHaveLength(1)
  })
})
