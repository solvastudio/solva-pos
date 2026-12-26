import { describe, expect, it } from 'vitest'
import type { PermissionCode } from '~/modules/identity/shared'
import { adminBottomTabsFor } from './bottom-tabs'

const perms = (...codes: PermissionCode[]): PermissionCode[] => codes
const shape = (permissions: PermissionCode[]) =>
  adminBottomTabsFor(permissions).map((t) => [t.id, t.path])

describe('adminBottomTabsFor', () => {
  it('keeps only the dashboard tab when the caller holds no permission', () => {
    expect(shape([])).toEqual([['dashboard', '/admin']])
  })

  it('opens the first allowed report from the reports tab', () => {
    expect(shape(perms('report.view'))).toEqual([
      ['dashboard', '/admin'],
      ['reports', '/admin/reports/sales'],
      ['stock', '/admin/stock'],
    ])
  })

  it('offers every tab to a caller with the full permission set', () => {
    expect(
      shape(perms('report.view', 'catalog.view', 'catalog.manage', 'inventory.manage')),
    ).toEqual([
      ['dashboard', '/admin'],
      ['reports', '/admin/reports/sales'],
      ['catalog', '/admin/catalog'],
      ['stock', '/admin/stock'],
    ])
  })

  it('sends a warehouse-only caller to the stock documents', () => {
    expect(shape(perms('inventory.manage'))).toEqual([
      ['dashboard', '/admin'],
      ['stock', '/admin/stock/documents/receipts'],
    ])
  })

  it('hides the catalog tab without a catalog permission', () => {
    expect(shape(perms('report.view')).map(([id]) => id)).not.toContain('catalog')
  })

  it('marks the dashboard tab as exact and the others as prefixes', () => {
    const tabs = adminBottomTabsFor(perms('report.view', 'catalog.view'))
    expect(tabs.map((t) => [t.id, t.exact])).toEqual([
      ['dashboard', true],
      ['reports', false],
      ['catalog', false],
      ['stock', false],
    ])
  })
})
