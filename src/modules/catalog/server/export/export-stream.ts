import '@tanstack/react-start/server-only'
import { appendAudit } from '~/modules/audit/public'
import { assertTenantAllowsFnb } from '~/modules/identity/public'
import { withTenant, withTenantReadOnly } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { CSV_IMPORT_MAX_DATA_ROWS } from '../../domain/csv-columns'
import { newIdFrom, nowIsoFrom, type CatalogActor, type CatalogServiceDeps } from '../auth'
import { listMatrixOutlets } from '../availability.repo'
import { listCategories } from '../category.repo'
import { toCsvLine } from '../csv/csv-safe'
import { queryExportProductIds } from '../query.repo'
import { listUoms } from '../uom.repo'
import type { CatalogExportRequest, ExportContext, ExportRowWriter } from './types'

const PRODUCTS_PER_CHUNK = 500
const BOM = '\uFEFF'
const EXPORT_TX_OPTIONS = { statementTimeoutMs: 60_000 } as const

export function requireCatalogExport(actor: CatalogActor): void {
  if (!actor.permissions.has('catalog.export')) {
    throw new AppError('FORBIDDEN', 'Missing required permission: catalog.export')
  }
  if (actor.outletIds === undefined) {
    throw new AppError('FORBIDDEN', 'Outlet scope is unknown')
  }
}

/**
 * Prepares one export: checks permission, resolves the filtered product ids and the export context,
 * and enforces the 50,000-row limit before any byte is streamed (BR-CAT-037 item 7, BR-CAT-041).
 */
export async function prepareCatalogExport(
  actor: CatalogActor,
  req: CatalogExportRequest,
  writer: ExportRowWriter,
): Promise<{ ctx: ExportContext; productIds: string[] }> {
  requireCatalogExport(actor)
  return withTenantReadOnly(
    actor.tenantId,
    async (tx) => {
      // Recipes exist only for tenants that allow F&B (BR-CAT-060).
      if (req.kind === 'recipe') await assertTenantAllowsFnb(tx, actor.tenantId)
      const categories = await listCategories(tx, actor.tenantId)
      const uoms = await listUoms(tx, actor.tenantId)
      const allOutlets = await listMatrixOutlets(tx, actor.tenantId)
      const scoped = actor.outletIds ?? null
      const outlets = scoped === null ? allOutlets : allOutlets.filter((o) => scoped.includes(o.id))

      const catById = new Map(categories.map((c) => [c.id, c]))
      const categoryPathById = new Map<string, string>()
      for (const c of categories) {
        const parent = c.parentId ? catById.get(c.parentId) : undefined
        categoryPathById.set(c.id, parent ? `${parent.name} > ${c.name}` : c.name)
      }
      const childIds = req.filter.categoryId
        ? categories.filter((c) => c.parentId === req.filter.categoryId).map((c) => c.id)
        : []
      const categoryIds = req.filter.categoryId ? [req.filter.categoryId, ...childIds] : null

      // An import template is the header row only (BR-CAT-041), so no product is read for it.
      const found = req.template
        ? { productIds: [], rowTotal: 0 }
        : await queryExportProductIds(tx, {
            tenantId: actor.tenantId,
            rowUnit: writer.rowUnit,
            search: req.filter.search,
            categoryIds,
            productType: req.filter.productType,
            sellable: req.filter.sellable,
          })
      if (found.rowTotal > CSV_IMPORT_MAX_DATA_ROWS) {
        throw new AppError('VALIDATION_FAILED', 'admin.catalog.export.tooManyRows')
      }

      return {
        productIds: found.productIds,
        ctx: {
          tenantId: actor.tenantId,
          scopedOutletIds: scoped,
          outlets,
          categoryPathById,
          uomCodeById: new Map(uoms.map((u) => [u.id, u.code])),
        },
      }
    },
    EXPORT_TX_OPTIONS,
  )
}

/** Streams BOM + header + rows; writes the `catalog.exported` audit entry after the last row. */
export async function* streamCatalogExport(
  actor: CatalogActor,
  req: CatalogExportRequest,
  writer: ExportRowWriter,
  prepared: { ctx: ExportContext; productIds: string[] },
  deps?: CatalogServiceDeps,
): AsyncGenerator<string> {
  const { ctx, productIds } = prepared
  yield `${BOM}${toCsvLine(writer.header(ctx))}\n`
  let rowCount = 0
  for (let i = 0; i < productIds.length; i += PRODUCTS_PER_CHUNK) {
    const chunk = productIds.slice(i, i + PRODUCTS_PER_CHUNK)
    const rows = await withTenantReadOnly(
      actor.tenantId,
      (tx) => writer.rows(tx, ctx, chunk),
      EXPORT_TX_OPTIONS,
    )
    if (rows.length === 0) continue
    rowCount += rows.length
    yield `${rows.map((r) => toCsvLine(r)).join('\n')}\n`
  }

  const nowIso = nowIsoFrom(deps)
  await withTenant(actor.tenantId, (tx) =>
    appendAudit(
      tx,
      {
        action: 'catalog.exported',
        entityType: 'catalog_export',
        entityId: null,
        entityLabel: req.kind,
        channel: 'ADMIN',
        beforeData: null,
        afterData: {
          kind: req.kind,
          filter: {
            q: req.filter.search ?? null,
            categoryId: req.filter.categoryId ?? null,
            type: req.filter.productType ?? null,
            sellable: req.filter.sellable ?? null,
          },
          rowCount,
          template: req.template,
        },
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
      },
      { newId: () => newIdFrom(deps), nowIso: () => nowIso },
    ),
  )
}
