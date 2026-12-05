import '@tanstack/react-start/server-only'
import { z } from 'zod'
import { normalizeQty, parseQty } from '~/lib/kernel'
import { appendAuditBatch, buildEntityChangeEntry, type AuditEntryInput } from '~/modules/audit/public'
import { writeMaster } from '~/modules/sync/public'
import { withTenant, withTenantReadOnly } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { createLogger } from '~/server/log'
import { barcodeKey } from '../../domain/barcode'
import { UOM_CSV_COLUMNS, type ImportMode, type UomCsvColumn } from '../../domain/csv-columns'
import { normalizePositiveFactor } from '../../domain/uom-factor'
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
import { CsvImportError, parseCsv } from '../csv/parse-csv'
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
import { planBarcodeReplace } from './barcode-replace-plan'
import { createErrorCollector, validateBarcodeCell } from './catalog-csv'
import { buildImportErrorFile } from './error-file'
import { consumeImportPlan, storeImportPlan } from './plan-cache'
import { IMPORT_TX_OPTIONS } from './tx-options'
import type { CommitImportResult, EntityDiffCounts, ImportReport } from './types'

const log = createLogger('catalog.import')

const UOM_CSV_ALIASES = Object.fromEntries(
  UOM_CSV_COLUMNS.map((c) => [c, c]),
) as Record<string, UomCsvColumn>

interface ValidatedUomRow {
  rowNumber: number
  skuCode: string
  uomCode: string
  normalizedFactor: string | null
  rawIsBase: string
  barcodes: string[] | null
}

interface UomImportPlan {
  kind: 'uom'
  fileName: string
  /** New sku_uom rows (planned ids; upsert may revive a deleted row with another id). */
  skuUomsToCreate: Array<{ id: string; skuId: string; uomId: string; conversionFactor: string }>
  /** Barcode inserts; `skuUomKey` = `${skuId}:${uomId}` so new sku_uoms resolve their real id at commit. */
  barcodesToAdd: Array<{
    skuUomKey: string
    barcode: string
    barcodeKey: string
    isPrimary: boolean
    sortOrder: number
  }>
  barcodesToRemove: string[]
  barcodePrimaryOn: string[]
  barcodePrimaryOff: string[]
  /** sku_uom ids whose barcode list changes (for the audit "before" read at commit). */
  touchedSkuUomIds: string[]
  affectedSkuIds: string[]
  summary: Record<string, EntityDiffCounts>
}

/** `null` = empty cell (keep the stored factor), `false` = invalid. */
function parseNormalizedPositiveFactor(raw: string): string | null | false {
  if (raw.trim().length === 0) return null
  return normalizePositiveFactor(raw) ?? false
}

export async function previewUomImport(
  actor: CatalogActor,
  csvText: string,
  fileName: string,
  mode: ImportMode = 'upsert',
  deps?: CatalogServiceDeps,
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
    if (err instanceof CsvImportError) {
      throw new AppError('VALIDATION_FAILED', `${err.code}: ${err.message}`)
    }
    throw err
  }

  const col = createErrorCollector()
  const rows: ValidatedUomRow[] = []
  const seenKeys = new Map<string, number>()
  const flaggedDupRows = new Set<number>()

  for (const rawRow of parsed.rows) {
    const c = rawRow.cells
    const rn = rawRow.rowNumber
    let rowOk = true

    const skuCode = c.sku_code?.trim() ?? ''
    if (!skuCode) {
      col.push(rn, 'sku_code', 'REQUIRED', 'import.error.required')
      rowOk = false
    }

    const uomCode = (c.uom?.trim() ?? '').toLowerCase()
    if (!uomCode) {
      col.push(rn, 'uom', 'REQUIRED', 'import.error.required')
      rowOk = false
    }

    const factorParsed = parseNormalizedPositiveFactor(c.factor ?? '')
    if (factorParsed === false) {
      col.push(rn, 'factor', 'INVALID_FORMAT', 'import.error.invalidFormat')
      rowOk = false
    }

    const barcodeResult = validateBarcodeCell(c.barcode, rn, col)
    if (barcodeResult === false) {
      rowOk = false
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
        rowOk = false
      } else {
        seenKeys.set(key, rn)
      }
    }

    if (rowOk && factorParsed !== false && barcodeResult !== false) {
      rows.push({
        rowNumber: rn,
        skuCode,
        uomCode,
        normalizedFactor: factorParsed,
        rawIsBase: c.is_base?.trim() ?? '',
        barcodes: barcodeResult,
      })
    }
  }

  const summary: Record<string, EntityDiffCounts> = {
    sku_uom: { create: 0, update: 0, unchanged: 0 },
    sku_uom_barcode: { create: 0, update: 0, unchanged: 0, deactivate: 0 },
  }

  const uniqueSkuCodes = Array.from(new Set(rows.map((r) => r.skuCode)))
  const allBarcodeKeysInFile = Array.from(
    new Set(rows.flatMap((r) => (r.barcodes ?? []).map((b) => barcodeKey(b)))),
  )

  const db = await withTenantReadOnly(
    actor.tenantId,
    async (tx) => {
      const skus = await listSkusByCodes(tx, actor.tenantId, uniqueSkuCodes)
      const productIds = Array.from(new Set(skus.map((s) => s.productId)))
      const products = await listProductsByIds(tx, actor.tenantId, productIds)
      const uoms = await listUoms(tx, actor.tenantId)
      const skuIds = skus.map((s) => s.id)
      const existing = await listSkuUomsBySkuIds(tx, actor.tenantId, skuIds)
      const existingBarcodes = await listBarcodesBySkuUomIds(
        tx,
        actor.tenantId,
        existing.map((e) => e.id),
      )
      const holders = await listActiveBarcodesByKeys(tx, actor.tenantId, allBarcodeKeysInFile)
      return { skus, products, uoms, existing, existingBarcodes, holders }
    },
    IMPORT_TX_OPTIONS,
  )

  const skuByCode = new Map(db.skus.map((s) => [s.skuCode.toLowerCase(), s]))
  const prodById = new Map(db.products.map((p) => [p.id, p]))
  const uomByCode = new Map(db.uoms.map((u) => [u.code.toLowerCase(), u]))
  const suByKey = new Map(db.existing.map((su) => [`${su.skuId}:${su.uomId}`, su]))
  const barcodesBySuId = new Map<string, SkuUomBarcodeRow[]>()
  for (const b of db.existingBarcodes) {
    const list = barcodesBySuId.get(b.skuUomId) ?? []
    list.push(b)
    barcodesBySuId.set(b.skuUomId, list)
  }
  const holderByKey = new Map(db.holders.map((h) => [h.barcodeKey, h.skuUomId]))

  const skuUomsToCreate: UomImportPlan['skuUomsToCreate'] = []
  const barcodesToAdd: UomImportPlan['barcodesToAdd'] = []
  const barcodesToRemove: string[] = []
  const barcodePrimaryOn: string[] = []
  const barcodePrimaryOff: string[] = []
  const touchedSkuUomIds = new Set<string>()
  const affectedSkuIds = new Set<string>()
  const seenBarcodesInFile = new Map<string, number>()

  let baseBarcodeIgnored = 0
  let isBaseIgnored = 0

  for (const row of rows) {
    const skuRow = skuByCode.get(row.skuCode.toLowerCase())
    if (!skuRow) {
      col.push(row.rowNumber, 'sku_code', 'UNKNOWN_SKU', 'import.error.unknownSku')
      continue
    }
    const uomRow = uomByCode.get(row.uomCode)
    if (!uomRow) {
      col.push(row.rowNumber, 'uom', 'UNKNOWN_UOM', 'import.error.unknownUom')
      continue
    }

    const prod = prodById.get(skuRow.productId)
    const isBase = prod?.baseUomId === uomRow.id

    if (row.rawIsBase !== '' && row.rawIsBase.toUpperCase() !== (isBase ? 'Y' : 'N')) {
      isBaseIgnored += 1
    }

    if (isBase) {
      if (row.normalizedFactor !== null && row.normalizedFactor !== '1') {
        col.push(
          row.rowNumber,
          'factor',
          'FACTOR_CHANGE_NOT_ALLOWED',
          'import.error.factorChangeNotAllowed',
        )
        continue
      }
      summary.sku_uom!.unchanged += 1

      if (row.barcodes !== null) {
        const baseSu = suByKey.get(`${skuRow.id}:${uomRow.id}`)
        const existingOrdered = [...(baseSu ? (barcodesBySuId.get(baseSu.id) ?? []) : [])]
          .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sortOrder - b.sortOrder)
          .map((b) => b.barcodeKey)
        const wantedKeys = row.barcodes.map((b) => barcodeKey(b))
        if (wantedKeys.join('|') !== existingOrdered.join('|')) {
          baseBarcodeIgnored += 1
        }
      }
      continue
    }

    const existingSu = suByKey.get(`${skuRow.id}:${uomRow.id}`)
    if (existingSu) {
      if (
        row.normalizedFactor !== null &&
        row.normalizedFactor !== normalizeQty(parseQty(existingSu.conversionFactor))
      ) {
        col.push(
          row.rowNumber,
          'factor',
          'FACTOR_CHANGE_NOT_ALLOWED',
          'import.error.factorChangeNotAllowed',
        )
        continue
      }
      summary.sku_uom!.unchanged += 1

      if (row.barcodes !== null) {
        let bcConflict = false
        for (const b of row.barcodes) {
          const key = barcodeKey(b)
          const prevRow = seenBarcodesInFile.get(key)
          if (prevRow !== undefined) {
            col.push(row.rowNumber, 'barcode', 'DUPLICATE_BARCODE', 'import.error.duplicateBarcode')
            bcConflict = true
          } else {
            seenBarcodesInFile.set(key, row.rowNumber)
          }
          const holderSuId = holderByKey.get(key)
          if (holderSuId !== undefined && holderSuId !== existingSu.id) {
            col.push(row.rowNumber, 'barcode', 'DUPLICATE_BARCODE', 'import.error.duplicateBarcode')
            bcConflict = true
          }
        }
        if (bcConflict) continue

        const existingList = barcodesBySuId.get(existingSu.id) ?? []
        const bPlan = planBarcodeReplace(existingList, row.barcodes)
        summary.sku_uom_barcode!.create += bPlan.toAdd.length
        summary.sku_uom_barcode!.update +=
          (bPlan.primaryOn ? 1 : 0) + bPlan.primaryOff.length
        summary.sku_uom_barcode!.unchanged += bPlan.unchanged
        summary.sku_uom_barcode!.deactivate =
          (summary.sku_uom_barcode!.deactivate ?? 0) + bPlan.toRemove.length

        const hasChanges =
          bPlan.toAdd.length > 0 ||
          bPlan.toRemove.length > 0 ||
          bPlan.primaryOn !== null ||
          bPlan.primaryOff.length > 0
        if (hasChanges) {
          const suKey = `${skuRow.id}:${uomRow.id}`
          for (const add of bPlan.toAdd) {
            barcodesToAdd.push({ skuUomKey: suKey, ...add })
          }
          for (const rem of bPlan.toRemove) {
            barcodesToRemove.push(rem.id)
          }
          if (bPlan.primaryOn) barcodePrimaryOn.push(bPlan.primaryOn)
          barcodePrimaryOff.push(...bPlan.primaryOff)
          touchedSkuUomIds.add(existingSu.id)
          affectedSkuIds.add(skuRow.id)
        }
      }
      continue
    }

    // New derived UOM on SKU
    if (mode === 'update_only') {
      col.push(row.rowNumber, 'uom', 'UNKNOWN_UOM', 'import.error.newUomNotAllowed')
      continue
    }
    if (row.normalizedFactor === null) {
      col.push(row.rowNumber, 'factor', 'REQUIRED', 'import.error.required')
      continue
    }

    let bcConflict = false
    if (row.barcodes !== null) {
      for (const b of row.barcodes) {
        const key = barcodeKey(b)
        const prevRow = seenBarcodesInFile.get(key)
        if (prevRow !== undefined) {
          col.push(row.rowNumber, 'barcode', 'DUPLICATE_BARCODE', 'import.error.duplicateBarcode')
          bcConflict = true
        } else {
          seenBarcodesInFile.set(key, row.rowNumber)
        }
        if (holderByKey.has(key)) {
          col.push(row.rowNumber, 'barcode', 'DUPLICATE_BARCODE', 'import.error.duplicateBarcode')
          bcConflict = true
        }
      }
    }
    if (bcConflict) continue

    const suId = newIdFrom(deps)
    skuUomsToCreate.push({
      id: suId,
      skuId: skuRow.id,
      uomId: uomRow.id,
      conversionFactor: row.normalizedFactor,
    })
    summary.sku_uom!.create += 1
    affectedSkuIds.add(skuRow.id)

    if (row.barcodes !== null) {
      const bPlan = planBarcodeReplace([], row.barcodes)
      summary.sku_uom_barcode!.create += bPlan.toAdd.length
      const suKey = `${skuRow.id}:${uomRow.id}`
      for (const add of bPlan.toAdd) {
        barcodesToAdd.push({ skuUomKey: suKey, ...add })
      }
    }
  }

  const warnings = [...parsed.warnings]
  if (baseBarcodeIgnored > 0) {
    warnings.push(
      `Base UOM rows are read-only: barcode ignored on ${baseBarcodeIgnored} row(s); edit base barcodes in catalog.csv`,
    )
  }
  if (isBaseIgnored > 0) {
    warnings.push(`Column is_base is informational: ignored on ${isBaseIgnored} row(s)`)
  }

  if (col.totalErrors > 0) {
    return {
      valid: false,
      warnings,
      errors: col.errors,
      totalErrors: col.totalErrors,
      summary,
      errorFile: buildImportErrorFile(parsed.headers, parsed.rows, col),
    }
  }

  const token = newIdFrom(deps)
  storeImportPlan<UomImportPlan>({
    token,
    tenantId: actor.tenantId,
    userId: actor.appUserId,
    kind: 'uom',
    plan: {
      kind: 'uom',
      fileName,
      skuUomsToCreate,
      barcodesToAdd,
      barcodesToRemove,
      barcodePrimaryOn,
      barcodePrimaryOff,
      touchedSkuUomIds: Array.from(touchedSkuUomIds),
      affectedSkuIds: Array.from(affectedSkuIds),
      summary,
    },
    nowMs: Date.parse(nowIsoFrom(deps)),
  })

  return {
    valid: true,
    token,
    warnings,
    errors: [],
    totalErrors: 0,
    summary,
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
            'Data changed since preview (barcode conflict); please run preview again',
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

      const { version: nextVersion } = await writeMaster(
        tx,
        { actorUserId: actor.appUserId },
        async (w) => {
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
              throw new AppError('VALIDATION_FAILED', 'Data changed since preview; please run preview again')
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
  )

  return { version, versionBumped: true, created, updated, unchanged }
}
