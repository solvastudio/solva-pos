import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PLAIN_ROUTES, SHELL_ROUTES, shellRouteFor } from './shell-routes'

function posRouteIds(): string[] {
  const source = readFileSync(resolve(process.cwd(), 'src/routeTree.gen.ts'), 'utf8')
  const start = source.indexOf('interface FileRoutesById')
  const block = source.slice(start, source.indexOf('\n}', start))
  return [...block.matchAll(/'(\/\$tenant\/pos[^']*)':/g)].map((m) => m[1]!)
}

describe('shell routes', () => {
  it('classifies every /pos route as shell or plain', () => {
    const ids = posRouteIds()
    expect(ids.length).toBeGreaterThan(20)
    expect([...ids].sort()).toEqual([...Object.keys(SHELL_ROUTES), ...PLAIN_ROUTES].sort())
  })

  it('highlights Tables when a bill is being paid', () => {
    expect(shellRouteFor('/$tenant/pos/pay', true)?.activeNav).toBe('tables')
    expect(shellRouteFor('/$tenant/pos/pay', false)?.activeNav).toBe('sell')
    expect(shellRouteFor('/$tenant/pos/login', false)).toBeNull()
  })

  it('hides the top bar on phones only when paying', () => {
    const hidden = Object.entries(SHELL_ROUTES).filter(([, route]) => route.hideHeaderOnPhone)
    expect(hidden.map(([id]) => id)).toEqual(['/$tenant/pos/pay'])
  })
})
