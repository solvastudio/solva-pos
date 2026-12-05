import '@tanstack/react-start/server-only'
import { z } from 'zod'
import { appendAuditBatch, type AuditEntryInput } from '~/modules/audit/public'
import { writeMaster } from '~/modules/sync/public'
import { withTenant, withTenantReadOnly } from '~/server/db'
import { AppError } from '~/server/error-classify'
import {
  AVAILABILITY_CSV_FIXED_COLUMNS,
  ERROR_FILE_EXTRA_COLUMNS,
  type AvailabilityCsvColumn,
} from '../../domain/csv-columns'
import type { AvailabilityStatus } from '../../shared'
import { auditDepsFrom, loadProductLabels, loadSkuLabels } from '../audit-rows'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogPermission,
  type CatalogActor,
  type CatalogServiceDeps,
} from '../auth'
import {
  listAvailabilityByProductIds,
  listMatrixOutlets,
  tombstoneAvailabilityRowsByIds,
  upsertAvailabilityBatch,
  type AvailabilityRow,
} from '../availability.repo'
import { availSnapshot } from '../availability.service'
import {
  CsvImportError,
  parseCsv,
  readRawCell,
  type ParseCsvResult,
} from '../csv/parse-csv'
import { listProductsByIds } from '../product.repo'
import { listSkusByCodes } from '../variant.repo'
import { planAvailabilityCell, type CellContext } from './availability-matrix'
import { createErrorCollector } from './catalog-csv'
import { buildImportErrorFile } from './error-file'
import { consumeImportPlan, storeImportPlan } from './plan-cache'
import { resolveOutletColumns, type OutletColumn } from './outlet-columns'
import { IMPORT_TX_OPTIONS } from './tx-options'
import type { CommitImportResult, EntityDiffCounts, ImportReport } from './types'

const AVAILABILITY_CSV_ALIASES = Object.fromEntries(
  AVAILABILITY_CSV_FIXED_COLUMNS.map((c) => [c, c]),
) as Record<string, AvailabilityCsvColumn>

interface ValidatedAvailRow {
  rowNumber: number
  skuCode: string
  cells: Array<{ column: string; outletId: string; status: AvailabilityStatus }>
}

interface AvailabilityUpsertItem {
  id: string
  outletId: string
  productId: string
  skuId: string | null
  status: AvailabilityStatus
}

interface AvailabilityImportPlan {
  kind: 'availability'
  fileName: string
  upserts: AvailabilityUpsertItem[]
  tombstoneIds: string[]
  affectedProductIds: string[]
  summary: { item_outlet_availability: EntityDiffCounts }
}

function parseAvailCell(raw: string): AvailabilityStatus | null | false {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  const upper = trimmed.toUpperCase()
  if (upper === 'AVAILABLE' || upper === 'UNAVAILABLE') return upper
  return false
}

export async function previewAvailabilityImport(
  actor: CatalogActor,
  csvText: string,
  fileName: string,
  deps?: CatalogServiceDeps,
): Promise<ImportReport> {
  requireCatalogPermission(actor)
  if (actor.outletIds === undefined) {
    throw new AppError('FORBIDDEN', 'Outlet scope is unknown')
  }
  const scopedOutletIds = actor.outletIds

  const col = createErrorCollector()
  const summary: { item_outlet_availability: EntityDiffCounts } = {
    item_outlet_availability: { create: 0, update: 0, unchanged: 0, deactivate: 0 },
  }

  let dbState: {
    parsed: ParseCsvResult<AvailabilityCsvColumn>
    outletColumns: OutletColumn[]
    skus: Awaited<ReturnType<typeof listSkusByCodes>>
    products: Awaited<ReturnType<typeof listProductsByIds>>
    avail: AvailabilityRow[]
  }

  try {
    dbState = await withTenantReadOnly(
      actor.tenantId,
      async (tx) => {
        const outlets = await listMatrixOutlets(tx, actor.tenantId)
        const parsed = parseCsv<AvailabilityCsvColumn>(csvText, {
          aliases: AVAILABILITY_CSV_ALIASES,
          requiredColumns: ['sku_code'],
          warnUnknownHeaders: false,
          maxColumns:
            AVAILABILITY_CSV_FIXED_COLUMNS.length +
            outlets.length +
            ERROR_FILE_EXTRA_COLUMNS.length,
        })

        const outletColumns = resolveOutletColumns(parsed.unmappedColumns, outlets, scopedOutletIds, col)

        if (col.totalErrors > 0) {
          return { parsed, outletColumns, skus: [], products: [], avail: [] }
        }

        const uniqueSkuCodes = Array.from(
          new Set(
            parsed.rows
              .map((r) => r.cells.sku_code?.trim() ?? '')
              .filter((code) => code.length > 0),
          ),
        )
        const skus = await listSkusByCodes(tx, actor.tenantId, uniqueSkuCodes)
        const productIds = Array.from(new Set(skus.map((s) => s.productId)))
        const products = await listProductsByIds(tx, actor.tenantId, productIds)
        const avail = await listAvailabilityByProductIds(tx, actor.tenantId, productIds)
        return { parsed, outletColumns, skus, products, avail }
      },
      IMPORT_TX_OPTIONS,
    )
  } catch (err) {
    if (err instanceof CsvImportError) {
      throw new AppError('VALIDATION_FAILED', `${err.code}: ${err.message}`)
    }
    throw err
  }

  const { parsed, outletColumns } = dbState
  if (col.totalErrors > 0) {
    return {
      valid: false,
      warnings: parsed.warnings,
      errors: col.errors,
      totalErrors: col.totalErrors,
      summary,
      errorFile: buildImportErrorFile(parsed.headers, parsed.rows, col),
    }
  }

  const rows: ValidatedAvailRow[] = []
  const seenSkuCodes = new Map<string, number>()
  const flaggedDupRows = new Set<number>()

  for (const rawRow of parsed.rows) {
    const c = rawRow.cells
    const rn = rawRow.rowNumber
    let ok = true

    const skuCode = c.sku_code?.trim() ?? ''
    if (!skuCode) {
      col.push(rn, 'sku_code', 'REQUIRED', 'import.error.required')
      ok = false
    } else {
      const key = skuCode.toLowerCase()
      const prev = seenSkuCodes.get(key)
      if (prev !== undefined) {
        if (!flaggedDupRows.has(prev)) {
          flaggedDupRows.add(prev)
          col.push(prev, 'sku_code', 'DUPLICATE_ROW', 'import.error.duplicateRow')
        }
        col.push(rn, 'sku_code', 'DUPLICATE_ROW', 'import.error.duplicateRow')
        ok = false
      } else {
        seenSkuCodes.set(key, rn)
      }
    }

    const cells: ValidatedAvailRow['cells'] = []
    for (const oc of outletColumns) {
      const rawCell = readRawCell(rawRow.raw, oc.index)
      const status = parseAvailCell(rawCell)
      if (status === false) {
        col.push(rn, oc.header, 'INVALID_FORMAT', 'import.error.invalidFormat')
        ok = false
      } else if (status !== null) {
        cells.push({ column: oc.header, outletId: oc.outletId, status })
      }
    }

    if (ok) {
      rows.push({ rowNumber: rn, skuCode, cells })
    }
  }

  const skuByCode = new Map(dbState.skus.map((s) => [s.skuCode.toLowerCase(), s]))
  const prodById = new Map(dbState.products.map((p) => [p.id, p]))
  const productRowByKey = new Map<string, { id: string; status: AvailabilityStatus }>()
  const overrideByKey = new Map<string, { id: string; status: AvailabilityStatus }>()
  for (const a of dbState.avail) {
    if (a.skuId === null) {
      productRowByKey.set(`${a.outletId}:${a.productId}`, { id: a.id, status: a.status })
    } else {
      overrideByKey.set(`${a.outletId}:${a.skuId}`, { id: a.id, status: a.status })
    }
  }

  const upsertByKey = new Map<string, AvailabilityUpsertItem>()
  const tombstoneIds = new Set<string>()
  const affectedProductIds = new Set<string>()

  for (const row of rows) {
    const skuRow = skuByCode.get(row.skuCode.toLowerCase())
    if (!skuRow) {
      col.push(row.rowNumber, 'sku_code', 'UNKNOWN_SKU', 'import.error.unknownSku')
      continue
    }
    const prod = prodById.get(skuRow.productId)
    if (!prod) continue

    for (const cell of row.cells) {
      const productRow = productRowByKey.get(`${cell.outletId}:${prod.id}`) ?? null
      const skuOverride = overrideByKey.get(`${cell.outletId}:${skuRow.id}`) ?? null
      const ctx: CellContext = {
        productActive: prod.isActive,
        skuActive: skuRow.isActive,
        hasVariants: prod.hasVariants,
        productRow,
        skuOverride,
      }

      const action = planAvailabilityCell(ctx, cell.status)
      if (action.type === 'unchanged') {
        summary.item_outlet_availability.unchanged += 1
        continue
      }
      if (action.type === 'error') {
        col.push(row.rowNumber, cell.column, action.code, 'import.error.itemInactive')
        continue
      }
      affectedProductIds.add(prod.id)

      if (action.type === 'upsertProductRow') {
        if (!productRow) {
          summary.item_outlet_availability.create += 1
          upsertByKey.set(`${cell.outletId}:${prod.id}:NULL`, {
            id: newIdFrom(deps),
            outletId: cell.outletId,
            productId: prod.id,
            skuId: null,
            status: action.status,
          })
        } else if (productRow.status !== action.status) {
          summary.item_outlet_availability.update += 1
          upsertByKey.set(`${cell.outletId}:${prod.id}:NULL`, {
            id: productRow.id,
            outletId: cell.outletId,
            productId: prod.id,
            skuId: null,
            status: action.status,
          })
        } else {
          summary.item_outlet_availability.unchanged += 1
        }
        if (action.tombstoneOverrideId && !tombstoneIds.has(action.tombstoneOverrideId)) {
          tombstoneIds.add(action.tombstoneOverrideId)
          summary.item_outlet_availability.deactivate =
            (summary.item_outlet_availability.deactivate ?? 0) + 1
        }
      } else if (action.type === 'upsertOverride') {
        if (skuOverride) {
          summary.item_outlet_availability.update += 1
        } else {
          summary.item_outlet_availability.create += 1
        }
        upsertByKey.set(`${cell.outletId}:${prod.id}:${skuRow.id}`, {
          id: skuOverride?.id ?? newIdFrom(deps),
          outletId: cell.outletId,
          productId: prod.id,
          skuId: skuRow.id,
          status: action.status,
        })
      } else if (action.type === 'tombstoneOverride') {
        if (!tombstoneIds.has(action.id)) {
          tombstoneIds.add(action.id)
          summary.item_outlet_availability.deactivate =
            (summary.item_outlet_availability.deactivate ?? 0) + 1
        }
      }
    }
  }

  if (col.totalErrors > 0) {
    return {
      valid: false,
      warnings: parsed.warnings,
      errors: col.errors,
      totalErrors: col.totalErrors,
      summary,
      errorFile: buildImportErrorFile(parsed.headers, parsed.rows, col),
    }
  }

  const token = newIdFrom(deps)
  storeImportPlan<AvailabilityImportPlan>({
    token,
    tenantId: actor.tenantId,
    userId: actor.appUserId,
    kind: 'availability',
    plan: {
      kind: 'availability',
      fileName,
      upserts: Array.from(upsertByKey.values()),
      tombstoneIds: Array.from(tombstoneIds),
      affectedProductIds: Array.from(affectedProductIds),
      summary,
    },
    nowMs: Date.parse(nowIsoFrom(deps)),
  })

  return {
    valid: true,
    token,
    warnings: parsed.warnings,
    errors: [],
    totalErrors: 0,
    summary,
  }
}

export async function commitAvailabilityImport(
  actor: CatalogActor,
  rawToken: string,
  deps?: CatalogServiceDeps,
): Promise<CommitImportResult> {
  requireCatalogPermission(actor)
  const tokenRes = z.string().min(1).safeParse(rawToken)
  if (!tokenRes.success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid import token')
  }

  const nowIso = nowIsoFrom(deps)
  const plan = consumeImportPlan<AvailabilityImportPlan>({
    token: tokenRes.data,
    tenantId: actor.tenantId,
    userId: actor.appUserId,
    kind: 'availability',
    nowMs: Date.parse(nowIso),
  })

  const s = plan.summary.item_outlet_availability
  const created = { item_outlet_availability: s.create }
  const updated = { item_outlet_availability: s.update }
  const unchanged = { item_outlet_availability: s.unchanged }

  if (plan.upserts.length === 0 && plan.tombstoneIds.length === 0) {
    return { version: null, versionBumped: false, created, updated, unchanged }
  }

  const batchId = newIdFrom(deps)

  const version = await withTenant(
    actor.tenantId,
    async (tx) => {
      const beforeRows = await listAvailabilityByProductIds(
        tx,
        actor.tenantId,
        plan.affectedProductIds,
      )
      const beforeByKey = new Map(
        beforeRows.map((r) => [`${r.outletId}:${r.productId}:${r.skuId ?? 'NULL'}`, r]),
      )
      const beforeById = new Map(beforeRows.map((r) => [r.id, r]))

      let tombstonedRows: AvailabilityRow[] = []
      const { version: nextVersion } = await writeMaster(
        tx,
        { actorUserId: actor.appUserId },
        async (w) => {
          if (plan.upserts.length > 0) {
            await upsertAvailabilityBatch(
              tx,
              w,
              plan.upserts.map((u) => ({ ...u, nowIso })),
            )
          }
          if (plan.tombstoneIds.length > 0) {
            tombstonedRows = await tombstoneAvailabilityRowsByIds(
              tx,
              w,
              plan.tombstoneIds,
              nowIso,
            )
          }
        },
      )

      const afterRows = await listAvailabilityByProductIds(
        tx,
        actor.tenantId,
        plan.affectedProductIds,
      )
      const afterByKey = new Map(
        afterRows.map((r) => [`${r.outletId}:${r.productId}:${r.skuId ?? 'NULL'}`, r]),
      )

      const overrideSkuIds = Array.from(
        new Set(
          [
            ...plan.upserts.map((u) => u.skuId),
            ...tombstonedRows.map((r) => r.skuId),
          ].filter((id): id is string => id !== null),
        ),
      )
      const skuLabels = await loadSkuLabels(tx, actor.tenantId, overrideSkuIds)
      const productLabels = await loadProductLabels(tx, actor.tenantId, plan.affectedProductIds)

      const entries: AuditEntryInput[] = []
      for (const item of plan.upserts) {
        const key = `${item.outletId}:${item.productId}:${item.skuId ?? 'NULL'}`
        const beforeRow = beforeByKey.get(key)
        const afterRow = afterByKey.get(key)
        if (!afterRow) continue
        if (beforeRow && beforeRow.status === afterRow.status) continue

        const entityLabel = item.skuId
          ? skuLabels.get(item.skuId)?.label
          : productLabels.get(item.productId)
        entries.push({
          action: 'availability.changed',
          entityType: 'item_outlet_availability',
          entityId: afterRow.id,
          outletId: afterRow.outletId,
          beforeData: availSnapshot(beforeRow ?? null),
          afterData: availSnapshot(afterRow),
          actorUserId: actor.appUserId,
          occurredAt: nowIso,
          channel: 'IMPORT',
          batchId,
          rootEntityType: 'product',
          rootEntityId: afterRow.productId,
          ...(entityLabel ? { entityLabel } : {}),
        })
      }

      for (const tom of tombstonedRows) {
        const beforeRow = beforeById.get(tom.id) ?? null
        const entityLabel = tom.skuId
          ? skuLabels.get(tom.skuId)?.label
          : productLabels.get(tom.productId)
        entries.push({
          action: 'availability.changed',
          entityType: 'item_outlet_availability',
          entityId: tom.id,
          outletId: tom.outletId,
          beforeData: availSnapshot(beforeRow),
          afterData: null,
          actorUserId: actor.appUserId,
          occurredAt: nowIso,
          channel: 'IMPORT',
          batchId,
          rootEntityType: 'product',
          rootEntityId: tom.productId,
          ...(entityLabel ? { entityLabel } : {}),
        })
      }

      if (entries.length > 0) {
        await appendAuditBatch(tx, entries, auditDepsFrom(deps, nowIso))
      }

      return nextVersion
    },
    IMPORT_TX_OPTIONS,
  )

  return { version, versionBumped: true, created, updated, unchanged }
}
