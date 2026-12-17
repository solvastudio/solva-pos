import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_UOMS, listUoms, seedDefaultUoms } from '~/modules/catalog/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { setupCatalogCsvFixture } from './helpers/catalog-csv-fixture'
import { withTestTenant } from './helpers/tenants'

describe('default units (BR-UOM-007)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('adds only the missing units, audits them, and does nothing the second time', async () => {
    // The fixture already creates pcs, dus and pak.
    const fx = await setupCatalogCsvFixture('defuom', [])

    expect(await seedDefaultUoms(fx.tenantId, 'SYSTEM')).toEqual(['kg', 'gram', 'liter', 'ml', 'porsi'])
    expect(await seedDefaultUoms(fx.tenantId, 'SYSTEM')).toEqual([])

    const codes = (await listUoms(fx.owner)).map((u) => u.code).sort()
    expect(codes).toEqual(DEFAULT_UOMS.map((u) => u.code).sort())

    const audit = await withTestTenant(fx.tenantId, (tx) =>
      tx.execute(sql`
        SELECT count(*)::int AS cnt FROM audit_log
        WHERE tenant_id = ${fx.tenantId}::uuid
          AND action = 'uom.created'
          AND channel = 'SYSTEM'
          AND actor_user_id IS NULL
      `),
    )
    expect(audit.rows[0]).toEqual({ cnt: 5 })
  })
})
