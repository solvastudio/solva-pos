import '@tanstack/react-start/server-only'
import { normalizeQty, parseQty } from '~/lib/kernel'
import { barcodeKey, canAutoBarcode } from '../../domain/barcode'
import type { ImportMode, UomCsvColumn } from '../../domain/csv-columns'
import { normalizePositiveFactor } from '../../domain/uom-factor'
import type { ParseCsvResult } from '../csv/parse-csv'
import type { ProductRow } from '../product.repo'
import type { SkuUomBarcodeRow } from '../sku-uom-barcode.repo'
import type { SkuUomRow } from '../sku-uom.repo'
import type { UomRow } from '../uom.repo'
import type { SkuRow } from '../variant.repo'
import { planBarcodeReplace } from './barcode-replace-plan'
import {
  isScientificNotation,
  pushScientificNotation,
  validateBarcodeCell,
  type ErrorCollector,
} from './catalog-csv'
import { createDuplicateRowChecker } from './import-report'
import type { EntityDiffCounts } from './types'
import { groupBy } from '~/lib/group-by'

export interface ValidatedUomRow {
  rowNumber: number
  skuCode: string
  uomCode: string
  normalizedFactor: string | null
  rawIsBase: string
  barcodes: string[] | null
}

export interface UomImportPlan {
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
  /** Units that get an internal barcode, numbered at commit (BR-CAT-062). */
  barcodesToGenerate: Array<{ skuUomKey: string; existingSkuUomId: string | null }>
  /** SKUs left without one because they are F&B menu items or inactive. */
  barcodeSkippedSkuCount: number
  /** sku_uom ids whose barcode list changes (for the audit "before" read at commit). */
  touchedSkuUomIds: string[]
  affectedSkuIds: string[]
  summary: Record<string, EntityDiffCounts>
}

/** Database rows the planner needs. */
export interface UomImportData {
  skus: SkuRow[]
  products: ProductRow[]
  uoms: UomRow[]
  existing: SkuUomRow[]
  existingBarcodes: SkuUomBarcodeRow[]
  /** Active barcodes anywhere in the tenant that match a barcode in the file. */
  holders: SkuUomBarcodeRow[]
}

/** `null` = empty cell (keep the stored factor), `false` = invalid. */
function parseNormalizedPositiveFactor(raw: string): string | null | false {
  if (raw.trim().length === 0) return null
  return normalizePositiveFactor(raw) ?? false
}

/** Cell checks that need no database. Rows with an error are reported and dropped. */
export function parseUomRows(
  csvRows: ParseCsvResult<UomCsvColumn>['rows'],
  col: ErrorCollector,
): ValidatedUomRow[] {
  const rows: ValidatedUomRow[] = []
  const isDuplicateRow = createDuplicateRowChecker(col)

  for (const rawRow of csvRows) {
    const c = rawRow.cells
    const rn = rawRow.rowNumber
    let rowOk = true

    const skuCode = c.sku_code?.trim() ?? ''
    if (!skuCode) {
      col.push(rn, 'sku_code', 'REQUIRED', 'import.error.required')
      rowOk = false
    } else if (isScientificNotation(skuCode)) {
      pushScientificNotation(rn, 'sku_code', col)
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

    if (skuCode && !isScientificNotation(skuCode) && uomCode && isDuplicateRow(`${skuCode.toLowerCase()}::${uomCode}`, rn)) {
      rowOk = false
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

  return rows
}

/** Changes collected while walking the rows. */
interface PlanState {
  col: ErrorCollector
  newId: () => string
  summary: Record<string, EntityDiffCounts>
  skuUomsToCreate: UomImportPlan['skuUomsToCreate']
  barcodesToAdd: UomImportPlan['barcodesToAdd']
  barcodesToRemove: string[]
  barcodePrimaryOn: string[]
  barcodePrimaryOff: string[]
  touchedSkuUomIds: Set<string>
  affectedSkuIds: Set<string>
  seenBarcodesInFile: Map<string, number>
  baseBarcodeIgnored: number
}

/** The base unit is read-only: only the factor is checked; different barcodes are counted and ignored. */
function planBaseUomRow(
  state: PlanState,
  row: ValidatedUomRow,
  baseBarcodes: readonly SkuUomBarcodeRow[],
): void {
  if (row.normalizedFactor !== null && row.normalizedFactor !== '1') {
    state.col.push(
      row.rowNumber,
      'factor',
      'FACTOR_CHANGE_NOT_ALLOWED',
      'import.error.factorChangeNotAllowed',
    )
    return
  }
  state.summary.sku_uom!.unchanged += 1

  if (row.barcodes !== null) {
    const existingOrdered = [...baseBarcodes]
      .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sortOrder - b.sortOrder)
      .map((b) => b.barcodeKey)
    const wantedKeys = row.barcodes.map((b) => barcodeKey(b))
    if (wantedKeys.join('|') !== existingOrdered.join('|')) {
      state.baseBarcodeIgnored += 1
    }
  }
}

/** An existing derived unit keeps its factor; only its barcode list may change. */
function planExistingUomRow(
  state: PlanState,
  row: ValidatedUomRow,
  existingSu: SkuUomRow,
  existingList: SkuUomBarcodeRow[],
  holderByKey: ReadonlyMap<string, string>,
): void {
  if (
    row.normalizedFactor !== null &&
    row.normalizedFactor !== normalizeQty(parseQty(existingSu.conversionFactor))
  ) {
    state.col.push(
      row.rowNumber,
      'factor',
      'FACTOR_CHANGE_NOT_ALLOWED',
      'import.error.factorChangeNotAllowed',
    )
    return
  }
  state.summary.sku_uom!.unchanged += 1

  if (row.barcodes === null) return

  let bcConflict = false
  for (const b of row.barcodes) {
    const key = barcodeKey(b)
    const prevRow = state.seenBarcodesInFile.get(key)
    if (prevRow !== undefined) {
      state.col.push(row.rowNumber, 'barcode', 'DUPLICATE_BARCODE', 'import.error.duplicateBarcode')
      bcConflict = true
    } else {
      state.seenBarcodesInFile.set(key, row.rowNumber)
    }
    const holderSuId = holderByKey.get(key)
    if (holderSuId !== undefined && holderSuId !== existingSu.id) {
      state.col.push(row.rowNumber, 'barcode', 'DUPLICATE_BARCODE', 'import.error.duplicateBarcode')
      bcConflict = true
    }
  }
  if (bcConflict) return

  const bPlan = planBarcodeReplace(existingList, row.barcodes)
  const counts = state.summary.sku_uom_barcode!
  counts.create += bPlan.toAdd.length
  counts.update += (bPlan.primaryOn ? 1 : 0) + bPlan.primaryOff.length
  counts.unchanged += bPlan.unchanged
  counts.deactivate = (counts.deactivate ?? 0) + bPlan.toRemove.length

  const hasChanges =
    bPlan.toAdd.length > 0 ||
    bPlan.toRemove.length > 0 ||
    bPlan.primaryOn !== null ||
    bPlan.primaryOff.length > 0
  if (!hasChanges) return

  const suKey = `${existingSu.skuId}:${existingSu.uomId}`
  for (const add of bPlan.toAdd) {
    state.barcodesToAdd.push({ skuUomKey: suKey, ...add })
  }
  for (const rem of bPlan.toRemove) {
    state.barcodesToRemove.push(rem.id)
  }
  if (bPlan.primaryOn) state.barcodePrimaryOn.push(bPlan.primaryOn)
  state.barcodePrimaryOff.push(...bPlan.primaryOff)
  state.touchedSkuUomIds.add(existingSu.id)
  state.affectedSkuIds.add(existingSu.skuId)
}

/** A derived unit the SKU does not have yet. */
function planNewUomRow(
  state: PlanState,
  row: ValidatedUomRow,
  target: { skuId: string; uomId: string },
  mode: ImportMode,
  holderByKey: ReadonlyMap<string, string>,
): void {
  if (mode === 'update') {
    state.col.push(row.rowNumber, 'uom', 'UNKNOWN_UOM', 'import.error.newUomNotAllowed')
    return
  }
  if (row.normalizedFactor === null) {
    state.col.push(row.rowNumber, 'factor', 'REQUIRED', 'import.error.required')
    return
  }

  let bcConflict = false
  if (row.barcodes !== null) {
    for (const b of row.barcodes) {
      const key = barcodeKey(b)
      const prevRow = state.seenBarcodesInFile.get(key)
      if (prevRow !== undefined) {
        state.col.push(row.rowNumber, 'barcode', 'DUPLICATE_BARCODE', 'import.error.duplicateBarcode')
        bcConflict = true
      } else {
        state.seenBarcodesInFile.set(key, row.rowNumber)
      }
      if (holderByKey.has(key)) {
        state.col.push(row.rowNumber, 'barcode', 'DUPLICATE_BARCODE', 'import.error.duplicateBarcode')
        bcConflict = true
      }
    }
  }
  if (bcConflict) return

  state.skuUomsToCreate.push({
    id: state.newId(),
    skuId: target.skuId,
    uomId: target.uomId,
    conversionFactor: row.normalizedFactor,
  })
  state.summary.sku_uom!.create += 1
  state.affectedSkuIds.add(target.skuId)

  if (row.barcodes !== null) {
    const bPlan = planBarcodeReplace([], row.barcodes)
    state.summary.sku_uom_barcode!.create += bPlan.toAdd.length
    const suKey = `${target.skuId}:${target.uomId}`
    for (const add of bPlan.toAdd) {
      state.barcodesToAdd.push({ skuUomKey: suKey, ...add })
    }
  }
}

/** Matches every row against the database and returns what commit has to write. */
export function planUomRows(
  rows: readonly ValidatedUomRow[],
  data: UomImportData,
  mode: ImportMode,
  col: ErrorCollector,
  newId: () => string,
  generateBarcodes = false,
): { changes: Omit<UomImportPlan, 'kind' | 'fileName'>; warnings: string[] } {
  const skuByCode = new Map(data.skus.map((s) => [s.skuCode.toLowerCase(), s]))
  const prodById = new Map(data.products.map((p) => [p.id, p]))
  const uomByCode = new Map(data.uoms.map((u) => [u.code.toLowerCase(), u]))
  const suByKey = new Map(data.existing.map((su) => [`${su.skuId}:${su.uomId}`, su]))
  const barcodesBySuId = groupBy(data.existingBarcodes, (b) => b.skuUomId)
  const holderByKey = new Map(data.holders.map((h) => [h.barcodeKey, h.skuUomId]))

  const state: PlanState = {
    col,
    newId,
    summary: {
      sku_uom: { create: 0, update: 0, unchanged: 0 },
      sku_uom_barcode: { create: 0, update: 0, unchanged: 0, deactivate: 0 },
    },
    skuUomsToCreate: [],
    barcodesToAdd: [],
    barcodesToRemove: [],
    barcodePrimaryOn: [],
    barcodePrimaryOff: [],
    touchedSkuUomIds: new Set(),
    affectedSkuIds: new Set(),
    seenBarcodesInFile: new Map(),
    baseBarcodeIgnored: 0,
  }
  let isBaseIgnored = 0
  const barcodesToGenerate: UomImportPlan['barcodesToGenerate'] = []
  const skippedSkuIds = new Set<string>()

  for (const row of rows) {
    const skuRow = skuByCode.get(row.skuCode.toLowerCase())
    if (!skuRow) {
      col.push(row.rowNumber, 'sku_code', 'UNKNOWN_SKU', 'import.error.unknownSku')
      continue
    }
    const uomRow = uomByCode.get(row.uomCode)
    if (!uomRow) {
      col.push(row.rowNumber, 'uom', 'UNKNOWN_UOM', 'import.error.unitMissing', { unit: row.uomCode })
      continue
    }

    const isBase = prodById.get(skuRow.productId)?.baseUomId === uomRow.id
    const existingSu = suByKey.get(`${skuRow.id}:${uomRow.id}`)
    const existingList = existingSu ? (barcodesBySuId.get(existingSu.id) ?? []) : []

    // "Add" mode never touches an existing (SKU, unit) pair, base unit included (BR-CAT-038).
    if (mode === 'add' && (isBase || existingSu)) {
      col.push(row.rowNumber, 'uom', 'SKU_UOM_EXISTS', 'import.error.skuUomExists')
      continue
    }

    if (row.rawIsBase !== '' && row.rawIsBase.toUpperCase() !== (isBase ? 'Y' : 'N')) {
      isBaseIgnored += 1
    }

    if (isBase) {
      planBaseUomRow(state, row, existingList)
    } else if (existingSu) {
      planExistingUomRow(state, row, existingSu, existingList, holderByKey)
    } else {
      planNewUomRow(state, row, { skuId: skuRow.id, uomId: uomRow.id }, mode, holderByKey)
    }

    // Empty cell and no stored barcode; a base unit without a stored row has nothing to attach a barcode to.
    const needsBarcode = row.barcodes === null && existingList.length === 0 && (existingSu !== undefined || !isBase)
    if (generateBarcodes && needsBarcode) {
      const product = prodById.get(skuRow.productId)
      if (product && canAutoBarcode(product, skuRow.isActive)) {
        barcodesToGenerate.push({
          skuUomKey: `${skuRow.id}:${uomRow.id}`,
          existingSkuUomId: existingSu?.id ?? null,
        })
        state.summary.sku_uom_barcode!.create += 1
        state.affectedSkuIds.add(skuRow.id)
      } else {
        skippedSkuIds.add(skuRow.id)
      }
    }
  }

  const warnings: string[] = []
  if (state.baseBarcodeIgnored > 0) {
    warnings.push(
      `Base UOM rows are read-only: barcode ignored on ${state.baseBarcodeIgnored} row(s); edit base barcodes in catalog.csv`,
    )
  }
  if (isBaseIgnored > 0) {
    warnings.push(`Column is_base is informational: ignored on ${isBaseIgnored} row(s)`)
  }

  return {
    changes: {
      skuUomsToCreate: state.skuUomsToCreate,
      barcodesToAdd: state.barcodesToAdd,
      barcodesToRemove: state.barcodesToRemove,
      barcodePrimaryOn: state.barcodePrimaryOn,
      barcodePrimaryOff: state.barcodePrimaryOff,
      barcodesToGenerate,
      barcodeSkippedSkuCount: skippedSkuIds.size,
      touchedSkuUomIds: Array.from(state.touchedSkuUomIds),
      affectedSkuIds: Array.from(state.affectedSkuIds),
      summary: state.summary,
    },
    warnings,
  }
}
