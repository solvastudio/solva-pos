import { afterAll, describe, expect, it } from 'vitest'
import { closePools } from '~/server/db'
import { ownerClient, withClient } from './helpers/db'

describe('catalog search trigram indexes (BR-CAT-056)', () => {
  afterAll(async () => {
    await closePools()
  })

  it('has partial GIN trigram indexes on product name/code and SKU code', async () => {
    const rows = await withClient(ownerClient, async (client) => {
      const res = await client.query<{ indexname: string; indexdef: string }>(
        `SELECT indexname, indexdef FROM pg_indexes
         WHERE indexname IN ('ix_product__name_trgm', 'ix_product__code_trgm', 'ix_sku__sku_code_trgm')
         ORDER BY indexname`,
      )
      return res.rows
    })
    expect(rows.map((r) => r.indexname)).toEqual([
      'ix_product__code_trgm',
      'ix_product__name_trgm',
      'ix_sku__sku_code_trgm',
    ])
    for (const row of rows) {
      expect(row.indexdef).toContain('USING gin')
      expect(row.indexdef).toContain('gin_trgm_ops')
      expect(row.indexdef).toContain('deleted_at IS NULL')
    }
  })
})
