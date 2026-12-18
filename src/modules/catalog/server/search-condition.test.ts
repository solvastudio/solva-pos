import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { parseCatalogSearch } from '../domain/search-input'
import { productSearchSql, skuUomSearchSql } from './search-condition'

const TENANT = '0192a000-0000-7000-8000-00000000b001'
const render = (fragment: ReturnType<typeof sql>) => new PgDialect().sqlToQuery(fragment)

describe('productSearchSql', () => {
  it('is TRUE without a term', () => {
    expect(render(productSearchSql(TENANT, null)).sql).toBe('TRUE')
  })

  it('unions name/code, SKU code and barcode branches and binds every value', () => {
    const term = parseCatalogSearch('Kaos-M')!
    const q = render(productSearchSql(TENANT, term))
    expect(q.sql).toContain('p.id IN (')
    expect(q.sql.match(/UNION ALL/g)).toHaveLength(2)
    expect(q.sql).toContain('b.barcode_key =')
    expect(q.params).toContain('%Kaos-M%')
    expect(q.params).toContain('kaos-m')
    expect(q.params.filter((p) => p === TENANT)).toHaveLength(3)
  })

  it('leaves out the barcode branch when the text is too long to be a barcode', () => {
    const term = parseCatalogSearch('a'.repeat(70))!
    const q = render(productSearchSql(TENANT, term))
    expect(q.sql.match(/UNION ALL/g)).toHaveLength(1)
    expect(q.sql).not.toContain('sku_uom_barcode')
  })

  it('uses the product id expression it is given', () => {
    const q = render(productSearchSql(TENANT, parseCatalogSearch('x'), sql`pg.id`))
    expect(q.sql).toContain('pg.id IN (')
  })
})

describe('skuUomSearchSql', () => {
  const cols = {
    productName: sql`p.name`,
    productCode: sql`p.code`,
    skuCode: sql`s.sku_code`,
    skuUomId: sql`su.id`,
  }

  it('is TRUE without a term', () => {
    expect(render(skuUomSearchSql(TENANT, null, cols)).sql).toBe('TRUE')
  })

  it('matches the three text columns and the unit barcode by key', () => {
    const q = render(skuUomSearchSql(TENANT, parseCatalogSearch('8991001000002'), cols))
    expect(q.sql).toContain('p.name ILIKE')
    expect(q.sql).toContain('s.sku_code ILIKE')
    expect(q.sql).toContain('su.id IN (')
    expect(q.params).toContain('08991001000002')
  })

  it('omits the barcode branch for text longer than a barcode', () => {
    const q = render(skuUomSearchSql(TENANT, parseCatalogSearch('a'.repeat(70)), cols))
    expect(q.sql).not.toContain('sku_uom_barcode')
  })
})
