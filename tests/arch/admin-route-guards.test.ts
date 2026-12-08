import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ADMIN_ACCESS_IDS, ADMIN_NAV_DEFS } from '~/lib/admin-nav/access'

const ROOT = resolve(import.meta.dirname, '../..')
const AUTHED_DIR = join(ROOT, 'src/routes/$tenant/admin/_authed')

// Routes allowed to have no guard call, each with the reason.
const UNGUARDED = new Map<string, string>([
  ['index.tsx', 'dashboard: every member may open it'],
  ['account.tsx', 'account page: every member may open it'],
  ['forbidden.tsx', 'landing page of denied navigations; guarding it would loop'],
  ['unavailable.tsx', 'landing page of business-type refusals; guarding it would loop'],
])

// The exact guard call each route must contain. A plain "has a guard" check would let a route
// guarded with the wrong access id (for example `audit.tsx` using `settings`) pass unnoticed.
const EXPECTED_GUARD = new Map<string, string>([
  ['attention.tsx', "adminGuard('attention')"],
  ['audit.tsx', "adminGuard('audit')"],
  ['availability.tsx', "adminGuard('availability')"],
  ['catalog/$productId.tsx', "adminGuard('catalog')"],
  ['catalog/import.tsx', "adminGuard('catalogImport')"],
  ['catalog/index.tsx', "adminGuard('catalog')"],
  ['catalog/new.tsx', "adminGuard('catalogNew')"],
  ['catalog/unknown-barcodes.tsx', "adminGuard('catalogUnknownBarcodes')"],
  ['catalog/labels.tsx', "adminGuard('catalogLabels')"],
  ['features.tsx', "adminGuard('features')"],
  ['prices.tsx', "adminGuard('prices')"],
  ['reports/index.tsx', 'reportsIndexRedirect'],
  ['reports/operations.tsx', "adminGuard('reportOperations')"],
  ['reports/sales.tsx', "adminGuard('reportSales')"],
  ['reports/shifts.tsx', "adminGuard('reportShifts')"],
  ['reports/purchases.tsx', "adminGuard('reportPurchases')"],
  ['settings.tsx', "adminGuard('settings')"],
  ['stock/documents.tsx', "adminGuard('stockDocuments')"],
  ['stock/card.tsx', "adminGuard('stockCard')"],
  ['stock/index.tsx', 'stockOverviewGuard'],
  ['tables.tsx', "adminGuard('tables')"],
  ['users.tsx', "adminGuard('users')"],
])

function collectRouteFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      collectRouteFiles(full, out)
    } else if (entry.endsWith('.tsx') && !entry.endsWith('.test.tsx')) {
      out.push(full)
    }
  }
  return out
}

const files = collectRouteFiles(AUTHED_DIR).map((f) =>
  relative(AUTHED_DIR, f).replace(/\\/g, '/'),
)

describe('arch/admin-route-guards', () => {
  it('lists every admin route as guarded or as an exception with a reason', () => {
    const unlisted = files.filter((rel) => !UNGUARDED.has(rel) && !EXPECTED_GUARD.has(rel))
    expect(unlisted).toEqual([])
  })

  it('keeps both lists honest (every listed file exists)', () => {
    for (const rel of [...UNGUARDED.keys(), ...EXPECTED_GUARD.keys()]) {
      expect(files, `${rel} is listed but does not exist`).toContain(rel)
    }
  })

  it('guards each route with its own access id', () => {
    const wrong: string[] = []
    for (const [rel, call] of EXPECTED_GUARD) {
      if (!readFileSync(join(AUTHED_DIR, rel), 'utf8').includes(call)) {
        wrong.push(`${rel} must contain ${call}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it('uses every guarded access id in at least one route', () => {
    // The stock overview guard checks `stockOverview` internally.
    const used = new Set<string>(['stockOverview'])
    for (const call of EXPECTED_GUARD.values()) {
      const id = /^adminGuard\('([A-Za-z]+)'\)$/.exec(call)?.[1]
      if (id) used.add(id)
    }
    const notGuarded = ADMIN_ACCESS_IDS.filter(
      (id) => id !== 'dashboard' && id !== 'account' && !used.has(id),
    )
    expect(notGuarded).toEqual([])
  })

  it('has a route file for every nav target', () => {
    const missing: string[] = []
    for (const def of ADMIN_NAV_DEFS) {
      for (const target of def.targets) {
        const rest = target.path.replace(/^\/admin\/?/, '')
        const candidates = rest === '' ? ['index.tsx'] : [`${rest}.tsx`, `${rest}/index.tsx`]
        if (!candidates.some((c) => existsSync(join(AUTHED_DIR, c)))) {
          missing.push(`${def.id}: ${target.path}`)
        }
      }
    }
    expect(missing).toEqual([])
  })
})
