// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useInstallPrompt } from './install-prompt'

describe('useInstallPrompt', () => {
  it('offers the captured prompt once', async () => {
    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.canInstall).toBe(false)

    const prompt = vi.fn().mockResolvedValue(undefined)
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt })
    act(() => {
      window.dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(true)
    expect(result.current.canInstall).toBe(true)

    await act(() => result.current.install())
    expect(prompt).toHaveBeenCalledOnce()
    expect(result.current.canInstall).toBe(false)
  })
})
