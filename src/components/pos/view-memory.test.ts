// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { forgetViews, useRememberedState } from './view-memory'

beforeEach(() => forgetViews())

describe('useRememberedState', () => {
  it('keeps the value per key across mounts', () => {
    const first = renderHook(() => useRememberedState<string | null>('sell:t1', null))
    act(() => first.result.current[1]('cat-1'))
    expect(first.result.current[0]).toBe('cat-1')
    first.unmount()

    const second = renderHook(() => useRememberedState<string | null>('sell:t1', null))
    expect(second.result.current[0]).toBe('cat-1')

    const next = renderHook(() => useRememberedState<string | null>('sell:t2', null))
    expect(next.result.current[0]).toBeNull()
  })
})
