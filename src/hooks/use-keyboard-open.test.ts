// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useKeyboardOpen } from './use-keyboard-open'

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('useKeyboardOpen', () => {
  it('is true only when the viewport shrinks while a text field has focus', () => {
    const viewport = Object.assign(new EventTarget(), { width: 412, height: 800 })
    Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true })
    const input = document.createElement('input')
    document.body.appendChild(input)

    const { result } = renderHook(() => useKeyboardOpen())
    const resize = (height: number) => {
      act(() => {
        viewport.height = height
        viewport.dispatchEvent(new Event('resize'))
      })
    }

    resize(450)
    expect(result.current).toBe(false)

    input.focus()
    resize(451)
    expect(result.current).toBe(true)

    resize(800)
    expect(result.current).toBe(false)
  })
})
