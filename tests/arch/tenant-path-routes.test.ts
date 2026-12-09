import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ADMIN_NAV_DEFS } from '~/lib/admin-nav/access'

const ROOT = resolve(import.meta.dirname, '../..')

/** Paths below the slug that are linked from code outside the nav definitions. */
const EXTRA_ADMIN_PATHS = ['/admin/account', '/admin/forbidden', '/admin/unavailable'] as const

function generatedFullPaths(): Set<string> {
  const text = readFileSync(resolve(ROOT, 'src/routeTree.gen.ts'), 'utf8')
  const afterHeader = text.split('export interface FileRoutesByFullPath {')[1]
  if (!afterHeader) throw new Error('FileRoutesByFullPath not found in routeTree.gen.ts')
  const block = afterHeader.split(/\r?\n\}/)[0] ?? ''
  const paths = new Set<string>()
  for (const match of block.matchAll(/^\s*'([^']+)':/gm)) {
    paths.add(match[1]!)
  }
  return paths
}

describe('architecture: data-driven tenant paths exist in the route tree', () => {
  const fullPaths = generatedFullPaths()
  const exists = (path: string) =>
    fullPaths.has(`/$tenant${path}`) || fullPaths.has(`/$tenant${path}/`)

  it('every nav definition target is a real route', () => {
    const missing: string[] = []
    for (const def of ADMIN_NAV_DEFS) {
      for (const target of def.targets) {
        if (!exists(target.path)) missing.push(`${def.id}: ${target.path}`)
      }
    }
    expect(missing).toEqual([])
  })

  it('the extra admin paths are real routes', () => {
    expect(EXTRA_ADMIN_PATHS.filter((p) => !exists(p))).toEqual([])
  })

  it('reads a non-trivial route tree', () => {
    expect(fullPaths.size).toBeGreaterThan(20)
    expect(fullPaths.has('/$tenant/admin/settings')).toBe(true)
  })
})
