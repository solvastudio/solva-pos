// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useFullSearch } from './use-full-search'

const layout = vi.hoisted(() => ({ phone: true }))
vi.mock('~/hooks/use-layout', () => ({ usePhoneLayout: () => layout.phone }))

describe('useFullSearch', () => {
  it('closes when the layout stops being a phone and stays closed', () => {
    const { result, rerender } = renderHook(() => useFullSearch([]))
    act(() => result.current.setOpen(true))
    expect(result.current.open).toBe(true)

    layout.phone = false
    rerender()
    expect(result.current.open).toBe(false)

    layout.phone = true
    rerender()
    expect(result.current.open).toBe(false)
  })
})
