import { describe, expect, it } from 'vitest'
import type { PermissionCode } from '~/modules/identity/shared'
import { buildAdminCrumbs, buildAdminTitle, readEntityLabel } from './breadcrumb'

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

function crumbs(pathname: string, permissions: PermissionCode[] = ALL, entityLabel?: string) {
  return buildAdminCrumbs({ pathname, slug: 'acme', permissions, entityLabel })
}

function shape(pathname: string, permissions: PermissionCode[] = ALL, entityLabel?: string) {
  return crumbs(pathname, permissions, entityLabel).map((c) => [
    c.kind,
    c.label ?? c.labelKey,
    c.path,
    c.current,
  ])
}

const identity = (key: string) => key

describe('buildAdminCrumbs', () => {
  it('gives the dashboard and the account page a single crumb without a group', () => {
    expect(shape('/acme/admin')).toEqual([['page', 'admin.nav.dashboard', null, true]])
    expect(shape('/acme/admin/account')).toEqual([['page', 'admin.nav.account', null, true]])
  })

  it('puts a plain-text group crumb before a top-level page', () => {
    expect(shape('/acme/admin/catalog')).toEqual([
      ['group', 'admin.nav.group.catalog', null, false],
      ['page', 'admin.nav.catalog', null, true],
    ])
    expect(shape('/acme/admin/reports/sales/')).toEqual([
      ['group', 'admin.nav.group.reports', null, false],
      ['page', 'admin.nav.reportSales', null, true],
    ])
  })

  it('links the parent for static sub pages', () => {
    expect(shape('/acme/admin/catalog/new')).toEqual([
      ['group', 'admin.nav.group.catalog', null, false],
      ['page', 'admin.nav.catalog', '/admin/catalog', false],
      ['page', 'admin.breadcrumb.catalogNew', null, true],
    ])
    expect(shape('/acme/admin/catalog/import')[2]).toEqual([
      'page',
      'admin.breadcrumb.catalogImport',
      null,
      true,
    ])
    expect(shape('/acme/admin/catalog/unknown-barcodes')[2]).toEqual([
      'page',
      'admin.breadcrumb.catalogUnknownBarcodes',
      null,
      true,
    ])
    expect(shape('/acme/admin/catalog/labels')[2]).toEqual([
      'page',
      'admin.breadcrumb.catalogLabels',
      null,
      true,
    ])
  })

  it('uses the entity label for a product detail page and a fallback without it', () => {
    expect(shape('/acme/admin/catalog/abc-123', ALL, 'Kopi Susu')).toEqual([
      ['group', 'admin.nav.group.catalog', null, false],
      ['page', 'admin.nav.catalog', '/admin/catalog', false],
      ['page', 'Kopi Susu', null, true],
    ])
    expect(shape('/acme/admin/catalog/abc-123')[2]).toEqual([
      'page',
      'admin.breadcrumb.detail',
      null,
      true,
    ])
  })

  it('links the menu of a stock document to the first page the caller may open', () => {
    expect(shape('/acme/admin/stock/documents/suppliers')[1]).toEqual([
      'page',
      'admin.nav.stockPurchasing',
      '/admin/stock/documents/receipts',
      false,
    ])
    expect(shape('/acme/admin/stock/documents/gr-adjustments', ['inventory.cost_adjust'])[1]).toEqual([
      'page',
      'admin.nav.stockPurchasing',
      '/admin/stock/documents/gr-adjustments',
      false,
    ])
  })

  it('puts the stock card and opening balance under the stock balance menu', () => {
    for (const path of ['/acme/admin/stock', '/acme/admin/stock/card', '/acme/admin/stock/opening']) {
      expect(shape(path)).toEqual([
        ['group', 'admin.nav.group.stock', null, false],
        ['page', 'admin.nav.stockBalance', null, true],
      ])
    }
  })

  it('titles the access denied page', () => {
    expect(shape('/acme/admin/forbidden')).toEqual([
      ['page', 'admin.forbidden.title', null, true],
    ])
  })

  it('titles the feature unavailable page with a single current crumb', () => {
    expect(shape('/acme/admin/unavailable')).toEqual([
      ['page', 'admin.unavailable.title', null, true],
    ])
  })

  it('returns nothing for other tenants, other apps and unknown pages', () => {
    expect(crumbs('/acme/pos')).toEqual([])
    expect(crumbs('/other/admin/catalog')).toEqual([])
    expect(crumbs('/acme/admin/zzz')).toEqual([])
    expect(buildAdminCrumbs({ pathname: '/acme/admin', slug: '', permissions: ALL })).toEqual([])
  })

  it('builds the crumbs of a stock document list', () => {
    expect(shape('/acme/admin/stock/documents/receipts')).toEqual([
      ['group', 'admin.nav.group.stock', null, false],
      ['page', 'admin.nav.stockPurchasing', '/admin/stock/documents/receipts', false],
      ['page', 'admin.stock.tabReceipts', null, true],
    ])
  })

  it('builds the crumbs of a new stock document', () => {
    expect(shape('/acme/admin/stock/documents/transfers/new').slice(2)).toEqual([
      ['page', 'admin.stock.tabTransfers', '/admin/stock/documents/transfers', false],
      ['page', 'admin.breadcrumb.stockDocNew', null, true],
    ])
  })

  it('uses the document number as the detail crumb and falls back to "Detail"', () => {
    const detail = '/acme/admin/stock/documents/receipts/abc'
    expect(shape(detail, ALL, 'GR-OUT01-1226-0001').slice(3)).toEqual([
      ['page', 'GR-OUT01-1226-0001', null, true],
    ])
    expect(shape(detail).slice(3)).toEqual([['page', 'admin.breadcrumb.detail', null, true]])
  })

  it('links the document crumb of an edit page to its detail page', () => {
    expect(shape('/acme/admin/stock/documents/receipts/abc/edit', ALL, 'GR-1').slice(2)).toEqual([
      ['page', 'admin.stock.tabReceipts', '/admin/stock/documents/receipts', false],
      ['page', 'GR-1', '/admin/stock/documents/receipts/abc', false],
      ['page', 'admin.breadcrumb.stockDocEdit', null, true],
    ])
  })

  it('keeps the supplier crumb of an edit page as plain text (there is no supplier detail page)', () => {
    expect(shape('/acme/admin/stock/documents/suppliers/abc/edit', ALL, 'PT Sumber Jaya').slice(3)).toEqual([
      ['page', 'PT Sumber Jaya', null, false],
      ['page', 'admin.breadcrumb.stockDocEdit', null, true],
    ])
  })

  it('titles a stock document page with the number first', () => {
    const list = crumbs('/acme/admin/stock/documents/receipts/abc', ALL, 'GR-1')
    expect(buildAdminTitle({ crumbs: list, translate: identity, tenantName: 'Acme' })).toBe(
      'GR-1 · admin.stock.tabReceipts · admin.nav.stockPurchasing · Acme · Admin',
    )
  })
})

describe('buildAdminTitle', () => {
  it('builds "{Page} · {Tenant} · Admin" and leaves the group out', () => {
    const title = buildAdminTitle({
      crumbs: crumbs('/acme/admin/catalog'),
      translate: identity,
      tenantName: 'Acme Coffee',
    })
    expect(title).toBe('admin.nav.catalog · Acme Coffee · Admin')
  })

  it('puts the entity first on a detail page', () => {
    const title = buildAdminTitle({
      crumbs: crumbs('/acme/admin/catalog/abc-123', ALL, 'Kopi Susu'),
      translate: identity,
      tenantName: 'Acme Coffee',
    })
    expect(title).toBe('Kopi Susu · admin.nav.catalog · Acme Coffee · Admin')
  })

  it('titles the access denied page and omits a missing tenant name', () => {
    const title = buildAdminTitle({
      crumbs: crumbs('/acme/admin/forbidden'),
      translate: identity,
      tenantName: null,
    })
    expect(title).toBe('admin.forbidden.title · Admin')
  })

  it('falls back to the legacy title for an unknown page', () => {
    const title = buildAdminTitle({
      crumbs: crumbs('/acme/admin/zzz'),
      translate: identity,
      tenantName: 'Acme Coffee',
    })
    expect(title).toBe('Admin · Acme Coffee')
  })

  it('puts the tab name first when one is given', () => {
    const title = buildAdminTitle({
      crumbs: crumbs('/acme/admin/catalog/abc-123', ALL, 'Kopi Susu'),
      translate: identity,
      tenantName: 'Acme Coffee',
      tabLabel: 'Varian',
    })
    expect(title).toBe('Varian · Kopi Susu · admin.nav.catalog · Acme Coffee · Admin')
  })

  it('ignores an empty tab name', () => {
    const title = buildAdminTitle({
      crumbs: crumbs('/acme/admin/catalog'),
      translate: identity,
      tenantName: 'Acme Coffee',
      tabLabel: '  ',
    })
    expect(title).toBe('admin.nav.catalog · Acme Coffee · Admin')
  })
})

describe('readEntityLabel', () => {
  it('returns null when no route supplied a label', () => {
    expect(readEntityLabel([])).toBeNull()
    expect(readEntityLabel([{ loaderData: undefined }, { loaderData: { other: 1 } }])).toBeNull()
  })

  it('returns the deepest non-empty label and ignores non-string values', () => {
    expect(
      readEntityLabel([
        { loaderData: { breadcrumbLabel: 'Parent' } },
        { loaderData: { breadcrumbLabel: ' Kopi Susu ' } },
        { loaderData: { breadcrumbLabel: 42 } },
      ]),
    ).toBe('Kopi Susu')
    expect(readEntityLabel([{ loaderData: { breadcrumbLabel: '  ' } }])).toBeNull()
  })
})
