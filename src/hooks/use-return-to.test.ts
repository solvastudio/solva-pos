import { describe, expect, it } from 'vitest'
import { historyOffsetTo, previousPathname, type NavigationLike } from './use-return-to'

function navigationWith(paths: string[], index: number): NavigationLike {
  return {
    currentEntry: { index },
    entries: () => paths.map((p) => ({ url: `https://pos.test${p}` })),
  }
}

describe('historyOffsetTo', () => {
  it('finds the nearest earlier entry', () => {
    const nav = navigationWith(['/acme/pos/sell', '/acme/pos/history', '/acme/pos/sell', '/acme/pos/done/1'], 3)
    expect(historyOffsetTo(nav, '/acme/pos/sell')).toBe(-1)
    expect(historyOffsetTo(nav, '/acme/pos/history')).toBe(-2)
  })

  it('ignores the current and later entries', () => {
    const nav = navigationWith(['/acme/pos/more', '/acme/pos/sell'], 0)
    expect(historyOffsetTo(nav, '/acme/pos/sell')).toBeNull()
  })

  it('is null without the Navigation API', () => {
    expect(historyOffsetTo(undefined, '/acme/pos/sell')).toBeNull()
  })
})

describe('previousPathname', () => {
  it('is the entry just behind the current one, or null at the start', () => {
    const paths = ['/acme/pos/more', '/acme/pos/shift/', '/acme/pos/shift/open']
    expect(previousPathname(navigationWith(paths, 2))).toBe('/acme/pos/shift')
    expect(previousPathname(navigationWith(paths, 0))).toBeNull()
    expect(previousPathname(undefined)).toBeNull()
  })
})
