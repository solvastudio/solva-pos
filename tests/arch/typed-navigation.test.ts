import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')

/** Files that may import `useNavigate` from the router. */
const USE_NAVIGATE_ALLOWED = new Set(['src/hooks/use-tenant-navigate.ts'])

/** Files that may use the router `Link` component directly (no tenant slug in these routes). */
const LINK_ALLOWED = new Set([
  'src/components/layout/TenantLink.tsx',
  'src/components/layout/PlatformShell.tsx',
])
const LINK_ALLOWED_PREFIXES = ['src/routes/platform/']

/** The global query-cache handler runs outside React and navigates by string on purpose. */
const HREF_NAVIGATE_ALLOWED = new Set(['src/router.tsx'])

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      collectSourceFiles(full, out)
    } else if (
      /\.(ts|tsx)$/.test(full) &&
      !/\.test\.(ts|tsx)$/.test(full) &&
      !full.endsWith('routeTree.gen.ts')
    ) {
      out.push(full)
    }
  }
  return out
}

function rel(file: string): string {
  return relative(ROOT, file).replace(/\\/g, '/')
}

const FILES = collectSourceFiles(join(ROOT, 'src')).map((file) => ({
  path: rel(file),
  text: readFileSync(file, 'utf8'),
}))

// A free call `useNavigate(`; `Route.useNavigate()` (typed per route) is not matched.
const USE_NAVIGATE_CALL = /(?<![.\w])useNavigate\s*\(/
const ROUTER_LINK_IMPORT = /import\s*\{[^}]*\bLink\b[^}]*\}\s*from\s*['"]@tanstack\/react-router['"]/
const NAVIGATE_WITH_HREF = /navigate\s*\(\s*\{[^}]*\bhref\s*:/
const TO_FROM_TENANT_HREF = /\bto\s*[:=]\s*\{?\s*tenantHref\(/
const SPA_LINK = /\bSpaLink\b/

describe('architecture: typed navigation', () => {
  it('scans a non-trivial number of source files', () => {
    expect(FILES.length).toBeGreaterThan(100)
  })

  it('SpaLink is gone', () => {
    expect(existsSync(join(ROOT, 'src/components/layout/SpaLink.tsx'))).toBe(false)
    expect(FILES.filter((f) => SPA_LINK.test(f.text)).map((f) => f.path)).toEqual([])
  })

  it('useNavigate is only called through useTenantNavigate', () => {
    const offenders = FILES.filter(
      (f) => USE_NAVIGATE_CALL.test(f.text) && !USE_NAVIGATE_ALLOWED.has(f.path),
    ).map((f) => f.path)
    expect(offenders).toEqual([])
  })

  it('the router Link component is only used where there is no tenant slug', () => {
    const offenders = FILES.filter(
      (f) =>
        ROUTER_LINK_IMPORT.test(f.text) &&
        !LINK_ALLOWED.has(f.path) &&
        !LINK_ALLOWED_PREFIXES.some((p) => f.path.startsWith(p)),
    ).map((f) => f.path)
    expect(offenders).toEqual([])
  })

  it('navigate() is never called with an href string', () => {
    const offenders = FILES.filter(
      (f) => NAVIGATE_WITH_HREF.test(f.text) && !HREF_NAVIGATE_ALLOWED.has(f.path),
    ).map((f) => f.path)
    expect(offenders).toEqual([])
  })

  it('tenantHref() is never used as a navigation target', () => {
    const offenders = FILES.filter((f) => TO_FROM_TENANT_HREF.test(f.text)).map((f) => f.path)
    expect(offenders).toEqual([])
  })

  it('the patterns catch the forbidden forms', () => {
    expect(USE_NAVIGATE_CALL.test('const n = useNavigate()')).toBe(true)
    expect(USE_NAVIGATE_CALL.test('const n = Route.useNavigate()')).toBe(false)
    expect(NAVIGATE_WITH_HREF.test("navigate({ href: '/x' })")).toBe(true)
    expect(NAVIGATE_WITH_HREF.test("navigate({ to: '/$tenant/x' })")).toBe(false)
    expect(TO_FROM_TENANT_HREF.test("navigate({ to: tenantHref(slug, '/admin') })")).toBe(true)
    expect(TO_FROM_TENANT_HREF.test("<Link to={tenantHref(slug, '/admin')} />")).toBe(true)
    expect(ROUTER_LINK_IMPORT.test("import { Link, useParams } from '@tanstack/react-router'")).toBe(
      true,
    )
  })
})
