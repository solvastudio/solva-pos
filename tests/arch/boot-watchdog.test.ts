import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The watchdog is an inline script (it must run before any bundle loads), so run its real text.
const root = readFileSync('src/routes/__root.tsx', 'utf8')
const literal = /const POS_BOOT_WATCHDOG_SCRIPT = `([\s\S]*?)`/.exec(root)![1]!
const script = new Function(`return \`${literal}\``)() as string

function boot(pathname: string, store = new Map<string, string>()) {
  const replaced: string[] = []
  const listeners = new Map<string, () => void>()
  const timers: Array<() => void> = []
  const window: Record<string, unknown> = {
    addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  }
  const sessionStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  }
  const location = { pathname, replace: (url: string) => replaced.push(url) }
  new Function('window', 'location', 'sessionStorage', 'setTimeout', 'clearTimeout', script)(
    window,
    location,
    sessionStorage,
    (fn: () => void) => timers.push(fn),
    () => timers.splice(0),
  )
  return { replaced, listeners, timers, window, store }
}

describe('POS boot watchdog script', () => {
  it('opens recovery on the second crash within a minute, not on the first', () => {
    const page = boot('/toko/pos/sell')
    page.listeners.get('error')!()
    expect(page.replaced).toEqual([])
    page.listeners.get('unhandledrejection')!()
    expect(page.replaced[0]).toMatch(/^\/toko\/pos\/recovery\?code=APP_ERROR&ref=D-\d{8}-\d{6}-00000$/)
  })

  it('counts a crash left by the previous load, and ignores one older than a minute', () => {
    const recent = new Map([['solva:toko:bootfail', JSON.stringify([Date.now() - 5_000])]])
    const again = boot('/toko/pos', recent)
    again.listeners.get('error')!()
    expect(again.replaced).toHaveLength(1)

    const old = new Map([['solva:toko:bootfail', JSON.stringify([Date.now() - 120_000])]])
    const later = boot('/toko/pos', old)
    later.listeners.get('error')!()
    expect(later.replaced).toEqual([])
  })

  it('opens recovery when the app never reports a successful boot', () => {
    const page = boot('/toko/pos')
    page.timers[0]!()
    expect(page.replaced).toHaveLength(1)
  })

  it('stands down after a successful boot', () => {
    const page = boot('/toko/pos', new Map([['solva:toko:bootfail', '[1]']]))
    ;(page.window.__solvaPosMarkBootOk as () => void)()
    expect(page.timers).toEqual([])
    expect(page.listeners.size).toBe(0)
    expect(page.store.size).toBe(0)
  })

  it('does nothing outside the cashier app or on the recovery page', () => {
    expect(boot('/toko/admin').listeners.size).toBe(0)
    expect(boot('/toko/pos/recovery').listeners.size).toBe(0)
  })
})
