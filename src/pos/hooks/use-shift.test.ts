// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SolvaDb } from '~/pos/db/solva-db'
import { useShift } from './use-shift'

const mocks = vi.hoisted(() => ({ next: null as ((shift: unknown) => void) | null }))

vi.mock('../data/shift.repo', () => ({
  observeOpenShiftForRegister: () => ({
    subscribe: (observer: { next: (shift: unknown) => void }) => {
      mocks.next = observer.next
      return { unsubscribe: () => undefined }
    },
  }),
}))

const DB = {} as SolvaDb

describe('useShift', () => {
  it('starts a remounted screen from the last known shift', () => {
    const first = renderHook(() => useShift(DB, 'reg-1'))
    expect(first.result.current.loading).toBe(true)
    act(() => mocks.next?.({ id: 's1' }))
    expect(first.result.current.openShift).toMatchObject({ id: 's1' })
    first.unmount()

    const second = renderHook(() => useShift(DB, 'reg-1'))
    expect(second.result.current).toMatchObject({ openShift: { id: 's1' }, loading: false })
  })
})
