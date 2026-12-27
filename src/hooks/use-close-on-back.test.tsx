// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Dialog } from '~/components/ui/Dialog'
import { changeLocale } from '~/i18n'

class FakeWatcher {
  static all: FakeWatcher[] = []
  onclose: (() => void) | null = null
  destroyed = false
  constructor() {
    FakeWatcher.all.push(this)
  }
  destroy() {
    this.destroyed = true
  }
}

const live = () => FakeWatcher.all.filter((w) => !w.destroyed)

beforeEach(async () => {
  await changeLocale('en-US')
  FakeWatcher.all = []
  vi.stubGlobal('CloseWatcher', FakeWatcher)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('useCloseOnBack in Dialog', () => {
  it('closes the dialog on a back request', () => {
    const onOpenChange = vi.fn()
    render(<Dialog open onOpenChange={onOpenChange} title="T" />)
    expect(live()).toHaveLength(1)
    act(() => live()[0]!.onclose!())
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('keeps a non-dismissible dialog open and keeps watching', () => {
    const onOpenChange = vi.fn()
    render(<Dialog open onOpenChange={onOpenChange} title="T" dismissible={false} />)
    const first = live()[0]!
    act(() => first.onclose!())
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(live()).toHaveLength(1)
    expect(live()[0]).not.toBe(first)
  })

  it('does not watch while closed', () => {
    render(<Dialog open={false} onOpenChange={vi.fn()} title="T" />)
    expect(FakeWatcher.all).toHaveLength(0)
  })
})
