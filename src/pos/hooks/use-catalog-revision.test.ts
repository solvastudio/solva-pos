// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SolvaDb } from '~/pos/db/solva-db'
import { useCatalogRevision } from './use-catalog-revision'

type CatalogIndexEvent = { tenantId: string; outletId: string; cursor: number }

const mocks = vi.hoisted(() => ({
  emit: null as ((event: CatalogIndexEvent) => void) | null,
}))

vi.mock('~/pos/db/catalog-index', () => ({
  subscribeCatalogIndex: (cb: (event: CatalogIndexEvent) => void) => {
    mocks.emit = cb
    return () => {
      mocks.emit = null
    }
  },
}))

const DB = { tenantId: 't1' } as unknown as SolvaDb

describe('useCatalogRevision', () => {
  it('counts catalog rebuilds for its own tenant and outlet only', () => {
    const { result, unmount } = renderHook(() => useCatalogRevision(DB, 'o1'))
    expect(result.current).toBe(0)

    act(() => mocks.emit?.({ tenantId: 't1', outletId: 'o1', cursor: 1 }))
    expect(result.current).toBe(1)

    act(() => mocks.emit?.({ tenantId: 't1', outletId: 'o2', cursor: 2 }))
    act(() => mocks.emit?.({ tenantId: 't2', outletId: 'o1', cursor: 3 }))
    expect(result.current).toBe(1)

    unmount()
    expect(mocks.emit).toBeNull()
  })

  it('does not subscribe without a database or an outlet', () => {
    mocks.emit = null
    renderHook(() => useCatalogRevision(null, 'o1'))
    renderHook(() => useCatalogRevision(DB, null))
    expect(mocks.emit).toBeNull()
  })
})
