import { describe, expect, it } from 'vitest'
import { createSearchOnlyMemory } from './search-only-memory'

describe('createSearchOnlyMemory', () => {
  it('returns null before anything is remembered', () => {
    const memory = createSearchOnlyMemory<string>()
    expect(memory.recall({ slug: 'acme', pathname: '/acme/admin/catalog' })).toBeNull()
  })

  it('returns the value for the same slug and pathname', () => {
    const memory = createSearchOnlyMemory<string>()
    memory.remember({ slug: 'acme', pathname: '/acme/admin/catalog' }, 'ctx')
    expect(memory.recall({ slug: 'acme', pathname: '/acme/admin/catalog' })).toBe('ctx')
  })

  it('treats the slug case-insensitively', () => {
    const memory = createSearchOnlyMemory<string>()
    memory.remember({ slug: 'Acme', pathname: '/acme/admin' }, 'ctx')
    expect(memory.recall({ slug: 'acme', pathname: '/acme/admin' })).toBe('ctx')
  })

  it('does not return the value for another pathname', () => {
    const memory = createSearchOnlyMemory<string>()
    memory.remember({ slug: 'acme', pathname: '/acme/admin/catalog' }, 'ctx')
    expect(memory.recall({ slug: 'acme', pathname: '/acme/admin/prices' })).toBeNull()
  })

  it('does not return the value for another tenant', () => {
    const memory = createSearchOnlyMemory<string>()
    memory.remember({ slug: 'acme', pathname: '/acme/admin' }, 'ctx')
    expect(memory.recall({ slug: 'other', pathname: '/acme/admin' })).toBeNull()
  })

  it('keeps only the most recent entry', () => {
    const memory = createSearchOnlyMemory<string>()
    memory.remember({ slug: 'acme', pathname: '/acme/admin/a' }, 'a')
    memory.remember({ slug: 'acme', pathname: '/acme/admin/b' }, 'b')
    expect(memory.recall({ slug: 'acme', pathname: '/acme/admin/a' })).toBeNull()
    expect(memory.recall({ slug: 'acme', pathname: '/acme/admin/b' })).toBe('b')
  })

  it('clear forgets the value', () => {
    const memory = createSearchOnlyMemory<string>()
    memory.remember({ slug: 'acme', pathname: '/acme/admin' }, 'ctx')
    memory.clear()
    expect(memory.recall({ slug: 'acme', pathname: '/acme/admin' })).toBeNull()
  })
})
