import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { closePools } from '~/server/db'
import { masterTx } from './helpers/master'
import { createTestTenant, uniqueSlug, withTestTenant } from './helpers/tenants'

async function seedBaseCatalog(tenantId: string, opts?: { hasVariants?: boolean }) {
  return masterTx(tenantId, async (client, version) => {
    const catId = (
      await client.query<{ id: string }>(
        `INSERT INTO category (tenant_id, version, name) VALUES ($1, $2, 'Beverages') RETURNING id`,
        [tenantId, version],
      )
    ).rows[0]!.id
    const pcsId = (
      await client.query<{ id: string }>(
        `INSERT INTO uom (tenant_id, version, code, name) VALUES ($1, $2, 'pcs', 'Pieces') RETURNING id`,
        [tenantId, version],
      )
    ).rows[0]!.id
    const dusId = (
      await client.query<{ id: string }>(
        `INSERT INTO uom (tenant_id, version, code, name) VALUES ($1, $2, 'dus', 'Carton') RETURNING id`,
        [tenantId, version],
      )
    ).rows[0]!.id
    const prodId = (
      await client.query<{ id: string }>(
        `INSERT INTO product (tenant_id, version, category_id, code, name, base_uom_id, has_variants)
         VALUES ($1, $2, $3, 'KOPI01', 'Kopi Susu', $4, $5) RETURNING id`,
        [tenantId, version, catId, pcsId, opts?.hasVariants ?? false],
      )
    ).rows[0]!.id
    return { catId, pcsId, dusId, prodId }
  })
}

describe('catalog barcode schema and case-insensitive codes (BR-CAT-023/025/026/027)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('rejects a duplicate active barcode_key within a tenant and accepts it after tombstone', async () => {
    const t = await createTestTenant(uniqueSlug('bc-dup'))
    const { pcsId, prodId } = await seedBaseCatalog(t.id)

    const { skuUomId, firstBarcodeId } = await masterTx(t.id, async (client, version) => {
      const skuId = (
        await client.query<{ id: string }>(
          `INSERT INTO sku (tenant_id, version, product_id, sku_code, is_default)
           VALUES ($1, $2, $3, 'KOPI01', true) RETURNING id`,
          [t.id, version, prodId],
        )
      ).rows[0]!.id
      const suId = (
        await client.query<{ id: string }>(
          `INSERT INTO sku_uom (tenant_id, version, sku_id, uom_id, conversion_factor, is_base)
           VALUES ($1, $2, $3, $4, 1, true) RETURNING id`,
          [t.id, version, skuId, pcsId],
        )
      ).rows[0]!.id
      const bcId = (
        await client.query<{ id: string }>(
          `INSERT INTO sku_uom_barcode (tenant_id, version, sku_uom_id, barcode, barcode_key, is_primary)
           VALUES ($1, $2, $3, '036000291452', '00036000291452', true) RETURNING id`,
          [t.id, version, suId],
        )
      ).rows[0]!.id
      return { skuUomId: suId, firstBarcodeId: bcId }
    })

    await expect(
      masterTx(t.id, async (client, version) => {
        await client.query(
          `INSERT INTO sku_uom_barcode (tenant_id, version, sku_uom_id, barcode, barcode_key, is_primary)
           VALUES ($1, $2, $3, '0036000291452', '00036000291452', false)`,
          [t.id, version, skuUomId],
        )
      }),
    ).rejects.toMatchObject({ code: '23505' })

    await masterTx(t.id, async (client, version) => {
      await client.query(
        `UPDATE sku_uom_barcode SET deleted_at = now(), is_primary = false, version = $2 WHERE id = $1`,
        [firstBarcodeId, version],
      )
      await client.query(
        `INSERT INTO sku_uom_barcode (tenant_id, version, sku_uom_id, barcode, barcode_key, is_primary)
         VALUES ($1, $2, $3, '0036000291452', '00036000291452', true)`,
        [t.id, version, skuUomId],
      )
    })
  })

  it('allows at most one active primary barcode per sku_uom', async () => {
    const t = await createTestTenant(uniqueSlug('bc-pri'))
    const { pcsId, prodId } = await seedBaseCatalog(t.id)

    const skuUomId = await masterTx(t.id, async (client, version) => {
      const skuId = (
        await client.query<{ id: string }>(
          `INSERT INTO sku (tenant_id, version, product_id, sku_code, is_default)
           VALUES ($1, $2, $3, 'KOPI01', true) RETURNING id`,
          [t.id, version, prodId],
        )
      ).rows[0]!.id
      const suId = (
        await client.query<{ id: string }>(
          `INSERT INTO sku_uom (tenant_id, version, sku_id, uom_id, conversion_factor, is_base)
           VALUES ($1, $2, $3, $4, 1, true) RETURNING id`,
          [t.id, version, skuId, pcsId],
        )
      ).rows[0]!.id
      await client.query(
        `INSERT INTO sku_uom_barcode (tenant_id, version, sku_uom_id, barcode, barcode_key, is_primary)
         VALUES ($1, $2, $3, '8991001000002', '08991001000002', true)`,
        [t.id, version, suId],
      )
      return suId
    })

    await expect(
      masterTx(t.id, async (client, version) => {
        await client.query(
          `INSERT INTO sku_uom_barcode (tenant_id, version, sku_uom_id, barcode, barcode_key, is_primary)
           VALUES ($1, $2, $3, '8991001000019', '08991001000019', true)`,
          [t.id, version, skuUomId],
        )
      }),
    ).rejects.toMatchObject({ code: '23505' })

    await masterTx(t.id, async (client, version) => {
      await client.query(
        `INSERT INTO sku_uom_barcode (tenant_id, version, sku_uom_id, barcode, barcode_key, is_primary)
         VALUES ($1, $2, $3, '8991001000019', '08991001000019', false)`,
        [t.id, version, skuUomId],
      )
    })
  })

  it('allows the same barcode_key in two different tenants', async () => {
    const t1 = await createTestTenant(uniqueSlug('bc-t1'))
    const t2 = await createTestTenant(uniqueSlug('bc-t2'))
    const c1 = await seedBaseCatalog(t1.id)
    const c2 = await seedBaseCatalog(t2.id)

    for (const [tenantId, cat] of [
      [t1.id, c1],
      [t2.id, c2],
    ] as const) {
      await masterTx(tenantId, async (client, version) => {
        const skuId = (
          await client.query<{ id: string }>(
            `INSERT INTO sku (tenant_id, version, product_id, sku_code, is_default)
             VALUES ($1, $2, $3, 'KOPI01', true) RETURNING id`,
            [tenantId, version, cat.prodId],
          )
        ).rows[0]!.id
        const suId = (
          await client.query<{ id: string }>(
            `INSERT INTO sku_uom (tenant_id, version, sku_id, uom_id, conversion_factor, is_base)
             VALUES ($1, $2, $3, $4, 1, true) RETURNING id`,
            [tenantId, version, skuId, cat.pcsId],
          )
        ).rows[0]!.id
        await client.query(
          `INSERT INTO sku_uom_barcode (tenant_id, version, sku_uom_id, barcode, barcode_key, is_primary)
           VALUES ($1, $2, $3, '4006381333931', '04006381333931', true)`,
          [tenantId, version, suId],
        )
      })
    }
  })

  it('rejects product codes and sku codes that differ only by case', async () => {
    const t = await createTestTenant(uniqueSlug('code-ci'))
    const { catId, pcsId, prodId } = await seedBaseCatalog(t.id, { hasVariants: true })

    await masterTx(t.id, async (client, version) => {
      await client.query(
        `INSERT INTO sku (tenant_id, version, product_id, sku_code, is_default)
         VALUES ($1, $2, $3, 'KOPI01', false)`,
        [t.id, version, prodId],
      )
    })

    await expect(
      masterTx(t.id, async (client, version) => {
        await client.query(
          `INSERT INTO product (tenant_id, version, category_id, code, name, base_uom_id, has_variants)
           VALUES ($1, $2, $3, 'kopi01', 'Kopi Lain', $4, true)`,
          [t.id, version, catId, pcsId],
        )
      }),
    ).rejects.toMatchObject({ code: '23505' })

    await expect(
      masterTx(t.id, async (client, version) => {
        await client.query(
          `INSERT INTO sku (tenant_id, version, product_id, sku_code, is_default)
           VALUES ($1, $2, $3, 'kopi01', false)`,
          [t.id, version, prodId],
        )
      }),
    ).rejects.toMatchObject({ code: '23505' })
  })

  it('enforces barcode_sequence range', async () => {
    const t = await createTestTenant(uniqueSlug('bc-seq'))

    await expect(
      withTestTenant(t.id, async (tx) => {
        await tx.execute(
          sql`INSERT INTO barcode_sequence (tenant_id, last_value) VALUES (${t.id}::uuid, 10000000000)`,
        )
      }),
    ).rejects.toMatchObject({ cause: { code: '23514' } })

    await withTestTenant(t.id, async (tx) => {
      await tx.execute(
        sql`INSERT INTO barcode_sequence (tenant_id, last_value) VALUES (${t.id}::uuid, 1)`,
      )
    })
  })
})
