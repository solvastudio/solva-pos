import { formatAppTitle } from '~/lib/brand'
import type { PermissionCode } from '~/modules/identity/shared'
import {
  ADMIN_NAV_DEFS,
  adminNavHref,
  getAdminNavDef,
  isAdminNavActive,
  type AdminNavGroupId,
  type AdminNavId,
  type AdminPath,
} from './access'
import {
  STOCK_DOC_TYPES,
  parseStockDocPath,
  stockDocDetailPath,
  stockDocListPath,
  type ParsedStockDocPath,
  type StockDocType,
} from './stock-docs'

export type AdminCrumbLabelKey =
  | `admin.nav.${AdminNavId}`
  | `admin.nav.group.${Exclude<AdminNavGroupId, 'home'>}`
  | StockDocType['labelKey']
  | 'admin.breadcrumb.catalogNew'
  | 'admin.breadcrumb.catalogImport'
  | 'admin.breadcrumb.catalogUnknownBarcodes'
  | 'admin.breadcrumb.catalogLabels'
  | 'admin.breadcrumb.stockDocuments'
  | 'admin.breadcrumb.stockDocNew'
  | 'admin.breadcrumb.stockDocEdit'
  | 'admin.breadcrumb.detail'
  | 'admin.forbidden.title'
  | 'admin.unavailable.title'

export interface AdminCrumb {
  /** `group` crumbs are plain text and never part of the page title. */
  kind: 'group' | 'page'
  /** i18n key of the label; `null` when `label` carries entity text. */
  labelKey: AdminCrumbLabelKey | null
  /** Literal entity text (for example a product name). */
  label: string | null
  /** Link target below the tenant slug; `null` for plain-text crumbs and the current page. */
  path: AdminPath | null
  current: boolean
}

export type AdminTranslate = (key: AdminCrumbLabelKey) => string

const SUBPAGES: readonly { path: AdminPath; parent: AdminNavId; labelKey: AdminCrumbLabelKey }[] = [
  { path: '/admin/catalog/new', parent: 'catalog', labelKey: 'admin.breadcrumb.catalogNew' },
  { path: '/admin/catalog/import', parent: 'catalog', labelKey: 'admin.breadcrumb.catalogImport' },
  {
    path: '/admin/catalog/unknown-barcodes',
    parent: 'catalog',
    labelKey: 'admin.breadcrumb.catalogUnknownBarcodes',
  },
  { path: '/admin/catalog/labels', parent: 'catalog', labelKey: 'admin.breadcrumb.catalogLabels' },
  { path: '/admin/stock/documents', parent: 'stock', labelKey: 'admin.breadcrumb.stockDocuments' },
]

const CATALOG_DETAIL = /^\/admin\/catalog\/([^/]+)$/
const CATALOG_STATIC_SEGMENTS = new Set(['new', 'import', 'unknown-barcodes', 'labels'])

function groupCrumb(group: AdminNavGroupId | 'profile'): AdminCrumb | null {
  if (group === 'home' || group === 'profile') return null
  return {
    kind: 'group',
    labelKey: `admin.nav.group.${group}`,
    label: null,
    path: null,
    current: false,
  }
}

function pageCrumb(
  labelKey: AdminCrumbLabelKey,
  path: AdminPath | null,
  current: boolean,
): AdminCrumb {
  return { kind: 'page', labelKey, label: null, path, current }
}

function parentCrumbs(
  parent: AdminNavId,
  permissions: readonly PermissionCode[],
): readonly AdminCrumb[] {
  const def = getAdminNavDef(parent)
  const group = groupCrumb(def.group)
  const path = adminNavHref(def, permissions) ?? def.targets[0].path
  return [...(group ? [group] : []), pageCrumb(`admin.nav.${def.id}`, path, false)]
}

/**
 * Crumbs of a stock document page: group, Stock, Documents (plain text), the document type, and then the
 * page itself. A supplier has no detail page, so its entity crumb stays plain text.
 */
function stockDocCrumbs(parsed: ParsedStockDocPath, input: AdminCrumbInput): readonly AdminCrumb[] {
  const type = STOCK_DOC_TYPES.find((t) => t.id === parsed.type)!
  const head = [
    ...parentCrumbs('stock', input.permissions),
    pageCrumb('admin.breadcrumb.stockDocuments', null, false),
  ]
  if (parsed.page === 'list') return [...head, pageCrumb(type.labelKey, null, true)]

  const typeCrumb = pageCrumb(type.labelKey, stockDocListPath(parsed.type), false)
  if (parsed.page === 'new') {
    return [...head, typeCrumb, pageCrumb('admin.breadcrumb.stockDocNew', null, true)]
  }

  const entity = input.entityLabel?.trim()
  const entityCrumb = (path: AdminPath | null, current: boolean): AdminCrumb =>
    entity
      ? { kind: 'page', labelKey: null, label: entity, path, current }
      : pageCrumb('admin.breadcrumb.detail', path, current)

  if (parsed.page === 'detail') return [...head, typeCrumb, entityCrumb(null, true)]

  const detailPath = parsed.type === 'suppliers' ? null : stockDocDetailPath(parsed.type, parsed.id!)
  return [
    ...head,
    typeCrumb,
    entityCrumb(detailPath, false),
    pageCrumb('admin.breadcrumb.stockDocEdit', null, true),
  ]
}

export interface AdminCrumbInput {
  pathname: string
  slug: string
  permissions: readonly PermissionCode[]
  entityLabel?: string | null
}

/** Breadcrumb for a back-office pathname; an empty list means the path is not a known page. */
export function buildAdminCrumbs(input: AdminCrumbInput): readonly AdminCrumb[] {
  const base = `/${input.slug}`
  const inTenant = input.pathname === base || input.pathname.startsWith(`${base}/`)
  if (!input.slug || !inTenant) return []

  let rest = input.pathname.slice(base.length)
  if (rest.length > 1 && rest.endsWith('/')) rest = rest.slice(0, -1)

  if (rest === '/admin/forbidden') return [pageCrumb('admin.forbidden.title', null, true)]
  if (rest === '/admin/unavailable') return [pageCrumb('admin.unavailable.title', null, true)]

  const sub = SUBPAGES.find((s) => s.path === rest)
  if (sub) {
    return [...parentCrumbs(sub.parent, input.permissions), pageCrumb(sub.labelKey, null, true)]
  }

  const stockDoc = parseStockDocPath(input.pathname, input.slug)
  if (stockDoc) return stockDocCrumbs(stockDoc, input)

  const detail = CATALOG_DETAIL.exec(rest)
  if (detail && !CATALOG_STATIC_SEGMENTS.has(detail[1]!)) {
    const entity = input.entityLabel?.trim()
    const last: AdminCrumb = entity
      ? { kind: 'page', labelKey: null, label: entity, path: null, current: true }
      : pageCrumb('admin.breadcrumb.detail', null, true)
    return [...parentCrumbs('catalog', input.permissions), last]
  }

  const def = ADMIN_NAV_DEFS.find((d) => isAdminNavActive(rest, d.activePrefix, d.exact === true))
  if (!def) return []
  const group = groupCrumb(def.group)
  return [...(group ? [group] : []), pageCrumb(`admin.nav.${def.id}`, null, true)]
}

export function adminCrumbText(crumb: AdminCrumb, translate: AdminTranslate): string {
  if (crumb.label) return crumb.label
  return crumb.labelKey ? translate(crumb.labelKey) : ''
}

export interface AdminTitleInput {
  crumbs: readonly AdminCrumb[]
  translate: AdminTranslate
  tenantName?: string | null
  /** Translated name of the active tab; placed first in the title. */
  tabLabel?: string | null
}

/** `{Entity} · {Page} · {Tenant} · Admin`; falls back to the legacy title when no crumb is known. */
export function buildAdminTitle(input: AdminTitleInput): string {
  const parts = input.crumbs
    .filter((c) => c.kind === 'page')
    .map((c) => adminCrumbText(c, input.translate))
    .filter((text) => text !== '')
    .reverse()
  const tab = input.tabLabel?.trim()
  if (tab && parts.length > 0) parts.unshift(tab)
  if (parts.length === 0) return formatAppTitle('admin', input.tenantName)
  const tenant = input.tenantName?.trim()
  return [...parts, ...(tenant ? [tenant] : []), 'Admin'].join(' · ')
}

/** Deepest `loaderData.breadcrumbLabel` among the matched routes, if any route supplied one. */
export function readEntityLabel(matches: readonly { loaderData?: unknown }[]): string | null {
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const data = matches[i]?.loaderData
    if (data && typeof data === 'object' && 'breadcrumbLabel' in data) {
      const label = (data as { breadcrumbLabel?: unknown }).breadcrumbLabel
      if (typeof label === 'string' && label.trim() !== '') return label.trim()
    }
  }
  return null
}
