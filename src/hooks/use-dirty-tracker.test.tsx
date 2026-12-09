// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useDirtyTracker } from './use-dirty-tracker'

function setup(initial: { a: number }) {
  return renderHook(({ s }) => useDirtyTracker(s), { initialProps: { s: initial } })
}

describe('useDirtyTracker', () => {
  it('starts clean', () => {
    expect(setup({ a: 1 }).result.current.dirty).toBe(false)
  })

  it('treats changes before the first interaction as defaults', () => {
    const { result, rerender } = setup({ a: 1 })
    rerender({ s: { a: 2 } })
    expect(result.current.dirty).toBe(false)
  })

  it('is dirty when the state differs after an interaction', () => {
    const { result, rerender } = setup({ a: 1 })
    act(() => result.current.touchProps.onChangeCapture())
    rerender({ s: { a: 3 } })
    expect(result.current.dirty).toBe(true)
  })

  it('is clean again when the member edits back to the saved value', () => {
    const { result, rerender } = setup({ a: 1 })
    act(() => result.current.touchProps.onInputCapture())
    rerender({ s: { a: 2 } })
    rerender({ s: { a: 1 } })
    expect(result.current.dirty).toBe(false)
  })

  it('becomes clean after markSaved, even when the saved state arrives later', () => {
    const { result, rerender } = setup({ a: 1 })
    act(() => result.current.touchProps.onClickCapture())
    rerender({ s: { a: 2 } })
    expect(result.current.dirty).toBe(true)
    act(() => result.current.markSaved())
    rerender({ s: { a: 2 } })
    expect(result.current.dirty).toBe(false)
    rerender({ s: { a: 5 } })
    expect(result.current.dirty).toBe(false)
  })

  it('counts edits made after a save', () => {
    const { result, rerender } = setup({ a: 1 })
    act(() => result.current.markSaved())
    rerender({ s: { a: 1 } })
    act(() => result.current.touchProps.onKeyDownCapture())
    rerender({ s: { a: 9 } })
    expect(result.current.dirty).toBe(true)
  })
})
