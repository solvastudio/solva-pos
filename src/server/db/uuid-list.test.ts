import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { uuidList } from './uuid-list'

describe('server/db/uuid-list', () => {
  it('binds every id as its own uuid parameter', () => {
    const query = new PgDialect().sqlToQuery(uuidList(['a', 'b']))
    expect(query.sql).toBe('$1::uuid, $2::uuid')
    expect(query.params).toEqual(['a', 'b'])
  })
})
