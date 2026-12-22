import '@tanstack/react-start/server-only'
import { z } from 'zod'
import { appendAuditBatch, buildEntityChangeEntry, type AuditEntryInput } from '~/modules/audit/public'
import { writeMaster } from '~/modules/sync/public'
import { withTenant, withTenantReadOnly } from '~/server/db'
import { AppError, isPgUniqueViolation } from '~/server/error-classify'
import { createLogger } from '~/server/log'
import { barcodeKey } from '../../domain/barcode'
import { UOM_CSV_COLUMNS, type ImportMode, type UomCsvColumn } from '../../domain/csv-columns'
import {
  auditDepsFrom,
  toSkuUomAuditRows,
  toSkuUomBarcodeAuditRows,
} from '../audit-rows'
import { SKU_UOM_AUDIT_SPEC, SKU_UOM_BARCODE_AUDIT_SPEC } from '../audit-specs'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogImport,
  requireCatalogPermission,
  type CatalogActor,
  type CatalogServiceDeps,
} from '../auth'
import { parseCsv } from '../csv/parse-csv'
import { listProductsByIds } from '../product.repo'
import {
  insertBarcodeRowsBatch,
  listActiveBarcodesByKeys,
  listBarcodesBySkuUomIds,
  setBarcodePrimaryFlagsByIds,
  tombstoneBarcodeRowsByIds,
  type SkuUomBarcodeRow,
} from '../sku-uom-barcode.repo'
import { listSkuUomsBySkuIds, upsertSkuUomBatch, type SkuUomRow } from '../sku-uom.repo'
import { listUoms } from '../uom.repo'
import { listSkusByCodes } from '../variant.repo'
import { createErrorCollector } from './catalog-csv'
import { invalidImportReport, rethrowCsvImportError } from './import-report'
import { consumeImportPlan, storeImportPlan } from './plan-cache'
import { IMPORT_TX_OPTIONS } from './tx-options'
import type { CommitImportResult, ImportPreviewOptions, ImportReport } from './types'
import {
  assertImportBarcodeTargets,
  generatedBarcodeRow,
  reserveImportBarcodes,
} from './generate-barcodes'
import {
  parseUomRows,
  planUomRows,
  type UomImportData,
  type UomImportPlan,
  type ValidatedUomRow,
} from './uom-import-plan'

const log = createLogger('catalog.import')

const UOM_CSV_ALIASES = Object.fromEntries(
  UOM_CSV_COLUMNS.map((c) => [c, c]),
) as Record<string, UomCsvColumn>

async function loadUomImportData(
  tenantId: string,
  rows: readonly ValidatedUomRow[],
): Promise<UomImportData> {
  const uniqueSkuCodes = Array.from(new Set(rows.map((r) => r.skuCode)))
  const allBarcodeKeysInFile = Array.from(
    new Set(rows.flatMap((r) => (r.barcodes ?? []).map((b) => barcodeKey(b)))),
  )

  return withTenantReadOnly(
    tenantId,
    async (tx) => {
      const skus = await listSkusByCodes(tx, tenantId, uniqueSkuCodes)
      const productIds = Array.from(new Set(skus.map((s) => s.productId)))
      const products = await listProductsByIds(tx, tenantId, productIds)
      const uoms = await listUoms(tx, tenantId)
      const skuIds = skus.map((s) => s.id)
      const existing = await listSkuUomsBySkuIds(tx, tenantId, skuIds)
      const existingBarcodes = await listBarcodesBySkuUomIds(
        tx,
        tenantId,
        existing.map((e) => e.id),
      )
      const holders = await listActiveBarcodesByKeys(tx, tenantId, allBarcodeKeysInFile)
      return { skus, products, uoms, existing, existingBarcodes, holders }
    },
    IMPORT_TX_OPTIONS,
  )
}

export async function previewUomImport(
  actor: CatalogActor,
  csvText: string,
  fileName: string,
  mode: ImportMode,
  deps?: CatalogServiceDeps,
  options: ImportPreviewOptions = {},
): Promise<ImportReport> {
  requireCatalogPermission(actor)
  requireCatalogImport(actor)

  let parsed: ReturnType<typeof parseCsv<UomCsvColumn>>
  try {
    parsed = parseCsv<UomCsvColumn>(csvText, {
      aliases: UOM_CSV_ALIASES,
      requiredColumns: ['sku_code', 'uom'],
    })
  } catch (err) {
    rethrowCsvImportError(err)
  }

  const col = createErrorCollector()
  const rows = parseUomRows(parsed.rows, col)
  const data = await loadUomImportData(actor.tenantId, rows)
  const planned = planUomRows(
    rows,
    data,
    mode,
    col,
    () => newIdFrom(deps),
    options.generateBarcodes === true,
  )
  const warnings = [...parsed.warnings, ...planned.warnings]
  const { summary } = planned.changes

  if (col.totalErrors > 0) {
    return invalidImportReport({
      warnings,
      col,
      summary,
      headers: parsed.headers,
      rows: parsed.rows,
      mode,
    })
  }

  const token = newIdFrom(deps)
  storeImportPlan<UomImportPlan>({
    token,
    tenantId: actor.tenantId,
    userId: actor.appUserId,
    kind: 'uom',
    plan: { kind: 'uom', fileName, ...planned.changes },
    nowMs: Date.parse(nowIsoFrom(deps)),
  })

  return {
    valid: true,
    token,
    warnings,
    errors: [],
    totalErrors: 0,
    summary,
    ...(options.generateBarcodes
      ? {
          generatedBarcodeCount: planned.changes.barcodesToGenerate.length,
          barcodeSkippedSkuCount: planned.changes.barcodeSkippedSkuCount,
        }
      : {}),
  }
}

export async function commitUomImport(
  actor: CatalogActor,
  rawToken: string,
  deps?: CatalogServiceDeps,
): Promise<CommitImportResult> {
  requireCatalogPermission(actor)
  requireCatalogImport(actor)
  const tokenRes = z.string().min(1).safeParse(rawToken)
  if (!tokenRes.success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid import token')
  }

  const nowIso = nowIsoFrom(deps)
  const plan = consumeImportPlan<UomImportPlan>({
    token: tokenRes.data,
    tenantId: actor.tenantId,
    userId: actor.appUserId,
    kind: 'uom',
    nowMs: Date.parse(nowIso),
  })

  const created = Object.fromEntries(
    Object.entries(plan.summary).map(([k, v]) => [k, v.create]),
  )
  const updated = Object.fromEntries(
    Object.entries(plan.summary).map(([k, v]) => [k, v.update]),
  )
  const unchanged = Object.fromEntries(
    Object.entries(plan.summary).map(([k, v]) => [k, v.unchanged]),
  )

  const totalMutations =
    plan.barcodesToGenerate.length +
    plan.skuUomsToCreate.length +
    plan.barcodesToAdd.length +
    plan.barcodesToRemove.length +
    plan.barcodePrimaryOn.length +
    plan.barcodePrimaryOff.length

  if (totalMutations === 0) {
    return { version: null, versionBumped: false, created, updated, unchanged }
  }

  const version = await withTenant(
    actor.tenantId,
    async (tx) => {
      if (plan.barcodesToAdd.length > 0) {
        const concurrentBarcodes = await listActiveBarcodesByKeys(
          tx,
          actor.tenantId,
          plan.barcodesToAdd.map((b) => b.barcodeKey),
        )
        if (concurrentBarcodes.length > 0) {
          throw new AppError(
            'VALIDATION_FAILED',
            'admin.import.dataChanged',
          )
        }
      }

      const beforeBarcodes = await listBarcodesBySkuUomIds(tx, actor.tenantId, plan.touchedSkuUomIds)
      const beforeBarcodeById = new Map(beforeBarcodes.map((b) => [b.id, b]))

      let afterSkuUoms: SkuUomRow[] = []
      const insertedBarcodeRows: Array<{
        id: string
        skuUomId: string
        barcode: string
        barcodeKey: string
        isPrimary: boolean
        sortOrder: number
      }> = []

      // Reserved before writeMaster: same lock order as the single "generate barcode" action.
      const generatedCodes = await reserveImportBarcodes(tx, actor.tenantId, {
        count: plan.barcodesToGenerate.length,
        reservedKeys: new Set(plan.barcodesToAdd.map((b) => b.barcodeKey)),
      })

      const { version: nextVersion } = await writeMaster(
        tx,
        { actorUserId: actor.appUserId },
        async (w) => {
          await assertImportBarcodeTargets(
            tx,
            actor.tenantId,
            plan.barcodesToGenerate.flatMap((t) => (t.existingSkuUomId ? [t.existingSkuUomId] : [])),
          )

          if (plan.skuUomsToCreate.length > 0) {
            await upsertSkuUomBatch(
              tx,
              w,
              plan.skuUomsToCreate.map((r) => ({ ...r, isBase: false, nowIso })),
            )
          }

          afterSkuUoms = await listSkuUomsBySkuIds(tx, actor.tenantId, plan.affectedSkuIds)
          const suIdByKey = new Map(afterSkuUoms.map((su) => [`${su.skuId}:${su.uomId}`, su.id]))

          if (plan.barcodesToRemove.length > 0) {
            const removed = await tombstoneBarcodeRowsByIds(tx, w, plan.barcodesToRemove, nowIso)
            if (removed !== plan.barcodesToRemove.length) {
              throw new AppError('VALIDATION_FAILED', 'admin.import.dataChanged')
            }
          }
          if (plan.barcodePrimaryOff.length > 0) {
            await setBarcodePrimaryFlagsByIds(tx, w, plan.barcodePrimaryOff, false, nowIso)
          }
          if (plan.barcodePrimaryOn.length > 0) {
            await setBarcodePrimaryFlagsByIds(tx, w, plan.barcodePrimaryOn, true, nowIso)
          }
          if (plan.barcodesToAdd.length > 0) {
            for (const add of plan.barcodesToAdd) {
              const skuUomId = suIdByKey.get(add.skuUomKey)
              if (!skuUomId) {
                throw new AppError('VALIDATION_FAILED', 'Missing SKU-UOM row for barcode insert')
              }
              insertedBarcodeRows.push({
                id: newIdFrom(deps),
                skuUomId,
                barcode: add.barcode,
                barcodeKey: add.barcodeKey,
                isPrimary: add.isPrimary,
                sortOrder: add.sortOrder,
              })
            }
            await insertBarcodeRowsBatch(tx, w, insertedBarcodeRows, nowIso)
          }

          if (generatedCodes.length > 0) {
            const generatedRows = plan.barcodesToGenerate.map((t, i) => {
              const skuUomId = suIdByKey.get(t.skuUomKey)
              if (!skuUomId) {
                throw new AppError('VALIDATION_FAILED', 'Missing SKU-UOM row for barcode insert')
              }
              return generatedBarcodeRow(newIdFrom(deps), skuUomId, generatedCodes[i]!)
            })
            await insertBarcodeRowsBatch(tx, w, generatedRows, nowIso)
            insertedBarcodeRows.push(...generatedRows)
          }

          return true
        },
      )

      const batchId = newIdFrom(deps)
      const auditEntries: AuditEntryInput[] = []

      if (plan.skuUomsToCreate.length > 0) {
        const createdKeys = new Set(plan.skuUomsToCreate.map((r) => `${r.skuId}:${r.uomId}`))
        const createdRows = afterSkuUoms.filter((su) => createdKeys.has(`${su.skuId}:${su.uomId}`))
        const auditRows = await toSkuUomAuditRows(tx, actor.tenantId, createdRows)
        for (const after of auditRows) {
          const entry = buildEntityChangeEntry(SKU_UOM_AUDIT_SPEC, {
            verb: 'created',
            before: null,
            after,
            actorUserId: actor.appUserId,
            occurredAt: nowIso,
            channel: 'IMPORT',
            batchId,
          })
          if (entry) auditEntries.push(entry)
        }
      }

      const removedRows = plan.barcodesToRemove
        .map((id) => beforeBarcodeById.get(id))
        .filter((r): r is SkuUomBarcodeRow => r !== undefined)
      if (removedRows.length > 0) {
        const auditRows = await toSkuUomBarcodeAuditRows(tx, actor.tenantId, removedRows, afterSkuUoms)
        for (const before of auditRows) {
          const entry = buildEntityChangeEntry(SKU_UOM_BARCODE_AUDIT_SPEC, {
            verb: 'deleted',
            before,
            after: null,
            actorUserId: actor.appUserId,
            occurredAt: nowIso,
            channel: 'IMPORT',
            batchId,
          })
          if (entry) auditEntries.push(entry)
        }
      }

      const toggledRows: Array<{ before: SkuUomBarcodeRow; nextPrimary: boolean }> = []
      for (const id of plan.barcodePrimaryOff) {
        const row = beforeBarcodeById.get(id)
        if (row) toggledRows.push({ before: row, nextPrimary: false })
      }
      for (const id of plan.barcodePrimaryOn) {
        const row = beforeBarcodeById.get(id)
        if (row) toggledRows.push({ before: row, nextPrimary: true })
      }
      if (toggledRows.length > 0) {
        const auditBefore = await toSkuUomBarcodeAuditRows(
          tx,
          actor.tenantId,
          toggledRows.map((t) => t.before),
          afterSkuUoms,
        )
        for (let i = 0; i < toggledRows.length; i += 1) {
          const before = auditBefore[i]!
          const after = { ...before, isPrimary: toggledRows[i]!.nextPrimary }
          const entry = buildEntityChangeEntry(SKU_UOM_BARCODE_AUDIT_SPEC, {
            verb: 'updated',
            before,
            after,
            actorUserId: actor.appUserId,
            occurredAt: nowIso,
            channel: 'IMPORT',
            batchId,
          })
          if (entry) auditEntries.push(entry)
        }
      }

      if (insertedBarcodeRows.length > 0) {
        const auditRows = await toSkuUomBarcodeAuditRows(
          tx,
          actor.tenantId,
          insertedBarcodeRows,
          afterSkuUoms,
        )
        for (const after of auditRows) {
          const entry = buildEntityChangeEntry(SKU_UOM_BARCODE_AUDIT_SPEC, {
            verb: 'created',
            before: null,
            after,
            actorUserId: actor.appUserId,
            occurredAt: nowIso,
            channel: 'IMPORT',
            batchId,
          })
          if (entry) auditEntries.push(entry)
        }
      }

      if (auditEntries.length > 0) {
        await appendAuditBatch(tx, auditEntries, auditDepsFrom(deps, nowIso))
      }

      log.info(
        {
          tenantId: actor.tenantId,
          userId: actor.appUserId,
          fn: 'commitUomImport',
          label: plan.fileName,
          rowCount: totalMutations,
        },
        'Committed UOM CSV import',
      )

      return nextVersion
    },
    IMPORT_TX_OPTIONS,
  ).catch((err: unknown) => {
    // A concurrent writer changed a barcode or unit between preview and commit; the whole import is rolled back.
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', 'admin.import.dataChanged')
    }
    throw err
  })

  return { version, versionBumped: true, created, updated, unchanged }
}
