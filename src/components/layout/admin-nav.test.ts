import { describe, expect, it } from 'vitest'
import type { PermissionCode } from '~/modules/identity/shared'
import { adminNavGroupViews } from './admin-nav'

const ALL: PermissionCode[] = [
  'report.view',
  'catalog.view',
  'catalog.manage',
  'inventory.manage',
  'flag.manage',
  'user.manage',
  'gap.annotate',
  'org.manage',
  'audit.view',
]

describe('components/layout/admin-nav', () => {
  it('gives the home group no heading and every other group a heading key', () => {
    const groups = adminNavGroupViews(ALL)
    expect(groups.map((g) => [g.id, g.labelKey])).toEqual([
      ['home', null],
      ['reports', 'admin.nav.group.reports'],
      ['catalog', 'admin.nav.group.catalog'],
      ['stock', 'admin.nav.group.stock'],
      ['operations', 'admin.nav.group.operations'],
      ['system', 'admin.nav.group.system'],
    ])
  })

  it('uses a different icon for every listed item', () => {
    const items = adminNavGroupViews(ALL).flatMap((g) => g.items)
    expect(items).toHaveLength(17)
    expect(new Set(items.map((i) => i.icon)).size).toBe(items.length)
  })

  it('carries the label key, path and active rule of each item', () => {
    const items = adminNavGroupViews(ALL).flatMap((g) => g.items)
    const dashboard = items.find((i) => i.id === 'dashboard')
    expect(dashboard).toMatchObject({
      path: '/admin',
      labelKey: 'admin.nav.dashboard',
      railLabelKey: 'admin.navRail.dashboard',
      activePrefix: '/admin',
      exact: true,
    })
    const balance = items.find((i) => i.id === 'stockBalance')
    expect(balance).toMatchObject({
      path: '/admin/stock',
      labelKey: 'admin.nav.stockBalance',
      railLabelKey: 'admin.navRail.stockBalance',
      exact: true,
      alsoActive: ['/admin/stock/card', '/admin/stock/opening'],
    })
  })

  it('shows only the dashboard when the caller holds no permission', () => {
    const groups = adminNavGroupViews([])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.items.map((i) => i.id)).toEqual(['dashboard'])
  })
})
