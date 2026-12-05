import '@tanstack/react-start/server-only'
import { z } from 'zod'
import { appendAuditBatch, type AuditEntryInput } from '~/modules/audit/public'
import { writeMaster } from '~/modules/sync/public'
import { withTenant, withTenantReadOnly } from '~/server/db'
import { AppError } from '~/server/error-classify'
import {
  ERROR_FILE_EXTRA_COLUMNS,
  PRICE_CSV_FIXED_COLUMNS,
  type PriceCsvColumn,
} from '../../domain/csv-columns'
import { auditDepsFrom, loadSkuLabels } from '../audit-rows'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogPermission,
  type CatalogActor,
  type CatalogServiceDeps,
} from '../auth'
import { listMatrixOutlets } from '../availability.repo'
import {
  CsvImportError,
  normalizeCsvHeader,
  parseCsv,
  readRawCell,
  type ParseCsvResult,
} from '../csv/parse-csv'
import { listActivePriceEntriesBySkuIds, upsertPriceEntryBatch } from '../price.repo'
import { priceSnapshot } from '../price.service'
import { listSkuUomsBySkuIds } from '../sku-uom.repo'
import { listUoms } from '../uom.repo'
import { listSkusByCodes } from '../variant.repo'
import { createErrorCollector } from './catalog-csv'
import { buildImportErrorFile } from './error-file'
import { consumeImportPlan, storeImportPlan } from './plan-cache'
import { resolveOutletColumns, type OutletColumn } from './outlet-columns'
import { IMPORT_TX_OPTIONS } from './tx-options'
import type { CommitImportResult, EntityDiffCounts, ImportReport } from './types'

const INTEGER_RE = /^\d+$/

const PRICE_CSV_ALIASES = Object.fromEntries(
  PRICE_CSV_FIXED_COLUMNS.map((c) => [c, c]),
) as Record<string, PriceCsvColumn>

interface ParsedPriceCell {
  outletId: string | null
  price: number
}

interface ValidatedPriceRow {
  rowNumber: number
  skuCode: string
  uomCode: string
  cells: ParsedPriceCell[]
}

interface PriceImportPlan {
  kind: 'price'
  fileName: string
  entriesToWrite: Array<{
    id: string
    skuId: string
    uomId: string
    outletId: string | null
    price: number
    currency: 'IDR'
  }>
  summary: { price_entry: EntityDiffCounts }
}

export async function previewPriceImport(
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
  const summary: { price_entry: EntityDiffCounts } = {
    price_entry: { create: 0, update: 0, unchanged: 0 },
  }

  let dbState: {
    parsed: ParseCsvResult<PriceCsvColumn>
    outletColumns: OutletColumn[]
    hasDefaultPriceCol: boolean
    skus: Awaited<ReturnType<typeof listSkusByCodes>>
    uoms: Awaited<ReturnType<typeof listUoms>>
    skuUoms: Awaited<ReturnType<typeof listSkuUomsBySkuIds>>
    prices: Awaited<ReturnType<typeof listActivePriceEntriesBySkuIds>>
  }

  try {
    dbState = await withTenantReadOnly(
      actor.tenantId,
      async (tx) => {
        const outlets = await listMatrixOutlets(tx, actor.tenantId)
        const parsed = parseCsv<PriceCsvColumn>(csvText, {
          aliases: PRICE_CSV_ALIASES,
          requiredColumns: ['sku_code', 'uom'],
          warnUnknownHeaders: false,
          maxColumns:
            PRICE_CSV_FIXED_COLUMNS.length + outlets.length + ERROR_FILE_EXTRA_COLUMNS.length,
        })

        const outletColumns = resolveOutletColumns(parsed.unmappedColumns, outlets, scopedOutletIds, col)

        const hasDefaultPriceCol = parsed.headers.some(
          (h) => normalizeCsvHeader(h) === 'default_price',
        )
        if (scopedOutletIds !== null && hasDefaultPriceCol) {
          col.push(1, 'default_price', 'OUTLET_OUT_OF_SCOPE', 'import.error.outletOutOfScope')
        }

        if (col.totalErrors > 0) {
          return {
            parsed,
            outletColumns,
            hasDefaultPriceCol,
            skus: [],
            uoms: [],
            skuUoms: [],
            prices: [],
          }
        }

        const uniqueSkuCodes = Array.from(
          new Set(
            parsed.rows
              .map((r) => r.cells.sku_code?.trim() ?? '')
              .filter((code) => code.length > 0),
          ),
        )
        const skus = await listSkusByCodes(tx, actor.tenantId, uniqueSkuCodes)
        const uoms = await listUoms(tx, actor.tenantId)
        const skuIds = skus.map((s) => s.id)
        const skuUoms = await listSkuUomsBySkuIds(tx, actor.tenantId, skuIds)
        const prices = await listActivePriceEntriesBySkuIds(tx, actor.tenantId, skuIds)
        return { parsed, outletColumns, hasDefaultPriceCol, skus, uoms, skuUoms, prices }
      },
      IMPORT_TX_OPTIONS,
    )
  } catch (err) {
    if (err instanceof CsvImportError) {
      throw new AppError('VALIDATION_FAILED', `${err.code}: ${err.message}`)
    }
    throw err
  }

  const { parsed, outletColumns, hasDefaultPriceCol } = dbState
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

  const rows: ValidatedPriceRow[] = []
  const seenKeys = new Map<string, number>()
  const flaggedDupRows = new Set<number>()

  for (const rawRow of parsed.rows) {
    const c = rawRow.cells
    const rn = rawRow.rowNumber
    let ok = true

    const skuCode = c.sku_code?.trim() ?? ''
    if (!skuCode) {
      col.push(rn, 'sku_code', 'REQUIRED', 'import.error.required')
      ok = false
    }

    const uomCode = (c.uom?.trim() ?? '').toLowerCase()
    if (!uomCode) {
      col.push(rn, 'uom', 'REQUIRED', 'import.error.required')
      ok = false
    }

    if (skuCode && uomCode) {
      const key = `${skuCode.toLowerCase()}::${uomCode}`
      const prev = seenKeys.get(key)
      if (prev !== undefined) {
        if (!flaggedDupRows.has(prev)) {
          flaggedDupRows.add(prev)
          col.push(prev, 'sku_code', 'DUPLICATE_ROW', 'import.error.duplicateRow')
        }
        col.push(rn, 'sku_code', 'DUPLICATE_ROW', 'import.error.duplicateRow')
        ok = false
      } else {
        seenKeys.set(key, rn)
      }
    }

    const cells: ParsedPriceCell[] = []
    const rawTargets: Array<{ column: string; outletId: string | null; rawValue: string }> = []
    if (hasDefaultPriceCol) {
      rawTargets.push({
        column: 'default_price',
        outletId: null,
        rawValue: c.default_price?.trim() ?? '',
      })
    }
    for (const oc of outletColumns) {
      rawTargets.push({
        column: oc.header,
        outletId: oc.outletId,
        rawValue: readRawCell(rawRow.raw, oc.index),
      })
    }

    for (const target of rawTargets) {
      if (!target.rawValue) continue
      if (!INTEGER_RE.test(target.rawValue)) {
        col.push(rn, target.column, 'INVALID_FORMAT', 'import.error.invalidFormat')
        ok = false
        continue
      }
      const price = Number(target.rawValue)
      if (!Number.isSafeInteger(price) || price < 0) {
        col.push(rn, target.column, 'PRICE_RANGE', 'import.error.priceRange')
        ok = false
        continue
      }
      cells.push({ outletId: target.outletId, price })
    }

    if (ok) {
      rows.push({ rowNumber: rn, skuCode, uomCode, cells })
    }
  }

  const skuByCode = new Map(dbState.skus.map((s) => [s.skuCode.toLowerCase(), s]))
  const uomByCode = new Map(dbState.uoms.map((u) => [u.code.toLowerCase(), u]))
  const skuUomSet = new Set(dbState.skuUoms.map((su) => `${su.skuId}:${su.uomId}`))
  const priceByKey = new Map(
    dbState.prices.map((p) => [`${p.skuId}:${p.uomId}:${p.outletId ?? 'NULL'}`, p]),
  )

  const entriesToWrite: PriceImportPlan['entriesToWrite'] = []

  for (const row of rows) {
    const skuRow = skuByCode.get(row.skuCode.toLowerCase())
    if (!skuRow) {
      col.push(row.rowNumber, 'sku_code', 'UNKNOWN_SKU', 'import.error.unknownSku')
      continue
    }

    const uomRow = uomByCode.get(row.uomCode)
    if (!uomRow || !skuUomSet.has(`${skuRow.id}:${uomRow.id}`)) {
      col.push(row.rowNumber, 'uom', 'UNKNOWN_UOM', 'import.error.unknownUom')
      continue
    }

    for (const cell of row.cells) {
      const key = `${skuRow.id}:${uomRow.id}:${cell.outletId ?? 'NULL'}`
      const existing = priceByKey.get(key)
      if (!existing) {
        summary.price_entry.create += 1
        entriesToWrite.push({
          id: newIdFrom(deps),
          skuId: skuRow.id,
          uomId: uomRow.id,
          outletId: cell.outletId,
          price: cell.price,
          currency: 'IDR',
        })
      } else if (existing.price !== cell.price) {
        summary.price_entry.update += 1
        entriesToWrite.push({
          id: existing.id,
          skuId: skuRow.id,
          uomId: uomRow.id,
          outletId: cell.outletId,
          price: cell.price,
          currency: 'IDR',
        })
      } else {
        summary.price_entry.unchanged += 1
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
  storeImportPlan<PriceImportPlan>({
    token,
    tenantId: actor.tenantId,
    userId: actor.appUserId,
    kind: 'price',
    plan: { kind: 'price', fileName, entriesToWrite, summary },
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

export async function commitPriceImport(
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
  const plan = consumeImportPlan<PriceImportPlan>({
    token: tokenRes.data,
    tenantId: actor.tenantId,
    userId: actor.appUserId,
    kind: 'price',
    nowMs: Date.parse(nowIso),
  })

  const created = { price_entry: plan.summary.price_entry.create }
  const updated = { price_entry: plan.summary.price_entry.update }
  const unchanged = { price_entry: plan.summary.price_entry.unchanged }

  if (plan.entriesToWrite.length === 0) {
    return { version: null, versionBumped: false, created, updated, unchanged }
  }

  const batchId = newIdFrom(deps)

  const version = await withTenant(
    actor.tenantId,
    async (tx) => {
      const affectedSkuIds = Array.from(new Set(plan.entriesToWrite.map((e) => e.skuId)))
      const skuUoms = await listSkuUomsBySkuIds(tx, actor.tenantId, affectedSkuIds)
      const skuUomSet = new Set(skuUoms.map((su) => `${su.skuId}:${su.uomId}`))
      for (const item of plan.entriesToWrite) {
        if (!skuUomSet.has(`${item.skuId}:${item.uomId}`)) {
          throw new AppError(
            'VALIDATION_FAILED',
            'Data changed since preview (missing SKU-UOM); please run preview again',
          )
        }
      }

      const beforeRows = await listActivePriceEntriesBySkuIds(tx, actor.tenantId, affectedSkuIds)
      const beforeByKey = new Map(
        beforeRows.map((p) => [`${p.skuId}:${p.uomId}:${p.outletId ?? 'NULL'}`, p]),
      )

      const { version: nextVersion } = await writeMaster(
        tx,
        { actorUserId: actor.appUserId },
        (w) =>
          upsertPriceEntryBatch(
            tx,
            w,
            plan.entriesToWrite.map((e) => ({ ...e, nowIso })),
          ),
      )

      const afterRows = await listActivePriceEntriesBySkuIds(tx, actor.tenantId, affectedSkuIds)
      const afterByKey = new Map(
        afterRows.map((p) => [`${p.skuId}:${p.uomId}:${p.outletId ?? 'NULL'}`, p]),
      )

      const labels = await loadSkuLabels(tx, actor.tenantId, affectedSkuIds)
      const auditEntries: AuditEntryInput[] = []
      for (const item of plan.entriesToWrite) {
        const key = `${item.skuId}:${item.uomId}:${item.outletId ?? 'NULL'}`
        const beforeRow = beforeByKey.get(key)
        const afterRow = afterByKey.get(key)
        if (!afterRow) continue
        if (beforeRow?.price === afterRow.price) continue
        const skuInfo = labels.get(item.skuId)
        auditEntries.push({
          action: 'price.changed',
          entityType: 'price_entry',
          entityId: afterRow.id,
          outletId: afterRow.outletId,
          beforeData: priceSnapshot(beforeRow ?? null),
          afterData: priceSnapshot(afterRow),
          actorUserId: actor.appUserId,
          occurredAt: nowIso,
          channel: 'IMPORT',
          batchId,
          ...(skuInfo
            ? { entityLabel: skuInfo.label, rootEntityType: 'product', rootEntityId: skuInfo.productId }
            : {}),
        })
      }

      if (auditEntries.length > 0) {
        await appendAuditBatch(tx, auditEntries, auditDepsFrom(deps, nowIso))
      }

      return nextVersion
    },
    IMPORT_TX_OPTIONS,
  )

  return { version, versionBumped: true, created, updated, unchanged }
}
