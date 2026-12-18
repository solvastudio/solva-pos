import '@tanstack/react-start/server-only'
import { AppError } from '~/server/error-classify'
import { BARCODE_MAX_LENGTH, MAX_BARCODES_PER_SKU_UOM, barcodeKey } from '../../domain/barcode'
import {
  CATALOG_CSV_COLUMNS,
  type CatalogCsvColumn,
  type ImportMode,
} from '../../domain/csv-columns'
import type { ProductType } from '../../shared'
import { CsvImportError, csvImportErrorMessage, parseCsv } from '../csv/parse-csv'
import {
  MAX_REPORTED_ROW_ERRORS,
  type ImportErrorParams,
  type ImportRowErrorCode,
  type ImportRowProblem,
  type RowError,
} from './types'

/** Kept as an alias so existing call sites compile; English header names only (BR-CAT-036). */
export type CatalogCsvCol = CatalogCsvColumn

/** Header lookup: exact English names only. Indonesian headers are rejected (EC-154). */
export const CATALOG_CSV_ALIASES: Readonly<Record<string, CatalogCsvCol>> = Object.fromEntries(
  CATALOG_CSV_COLUMNS.map((c) => [c, c]),
) as Record<string, CatalogCsvCol>

const PRODUCT_CODE_RE = /^[A-Za-z0-9\-_.]{1,30}$/
const SKU_CODE_RE = /^[A-Za-z0-9\-_.]{1,40}$/
const INTEGER_RE = /^-?\d+$/

/** What a spreadsheet writes for a long number (`4E+11`, `4,0E+11`); the original digits are lost. */
const SCIENTIFIC_NOTATION_RE = /^\d+([.,]\d+)?E\+\d+$/i

/** Distinct non-empty SKU codes of a parsed CSV, trimmed, in file order. */
export function uniqueSkuCodes(rows: ReadonlyArray<{ cells: { sku_code?: string | undefined } }>): string[] {
  return Array.from(new Set(rows.map((r) => r.cells.sku_code?.trim() ?? '').filter((code) => code.length > 0)))
}

export function isScientificNotation(value: string): boolean {
  return SCIENTIFIC_NOTATION_RE.test(value)
}

export function pushScientificNotation(rn: number, column: string, col: ErrorCollector): void {
  col.push(rn, column, 'INVALID_FORMAT', 'import.error.scientificNotation')
}

export interface ValidatedCatalogCsvRow {
  rowNumber: number
  categorySegments: string[]
  productCode: string
  productName: string
  productType: ProductType
  baseUomCode: string
  skuCode: string
  /** Add mode only: the product code is empty and is generated at commit (BR-CAT-051). */
  autoProductCode: boolean
  /** True when `sku_code` was left empty: it follows the product code (plain product) or the variant label. */
  skuDerived: boolean
  variantLabel: string | null
  /** Null = column empty or absent: keep the current barcodes (BR-CAT-035). */
  barcodes: string[] | null
  defaultPrice: number | null
  taxable: boolean
  trackStock: boolean
  isOpenPrice: boolean
  isActive: boolean
  /** Null = column empty or absent: keep the current value, or Y for a new product (BR-CAT-046). */
  isSellable: boolean | null
  /** Null = column empty or absent: keep the current override, or none for a new product (BR-CAT-052). */
  taxCode: 'PPN' | 'PB1' | null
}

export interface ErrorCollector {
  errors: RowError[]
  totalErrors: number
  /** Every error per CSV row (not capped), used for the downloadable error file. */
  byRow: Map<number, ImportRowProblem[]>
  push(
    row: number,
    column: string,
    code: ImportRowErrorCode,
    messageKey: string,
    params?: ImportErrorParams,
  ): void
}

export function createErrorCollector(): ErrorCollector {
  const errors: RowError[] = []
  const byRow = new Map<number, ImportRowProblem[]>()
  let totalErrors = 0
  return {
    errors,
    byRow,
    get totalErrors() {
      return totalErrors
    },
    push(row, column, code, messageKey, params) {
      const detail = params ? { params } : {}
      totalErrors += 1
      if (errors.length < MAX_REPORTED_ROW_ERRORS) {
        errors.push({ row, column, code, messageKey, ...detail })
      }
      const problem = { column, messageKey, ...detail }
      const list = byRow.get(row)
      if (list) {
        list.push(problem)
      } else {
        byRow.set(row, [problem])
      }
    },
  }
}

function parseBoolYN(raw: string | undefined, defaultVal: boolean): boolean | null {
  if (!raw || raw.trim() === '') return defaultVal
  const upper = raw.trim().toUpperCase()
  if (upper === 'Y') return true
  if (upper === 'N') return false
  return null
}

/**
 * Validates a pipe-separated barcode cell (`barcode1|barcode2`).
 * Returns normalized trimmed barcodes, `null` when empty, or `false` when invalid (errors pushed to `col`).
 */
export function validateBarcodeCell(
  raw: string | undefined,
  rn: number,
  col: ErrorCollector,
): string[] | null | false {
  const barcodePieces = (raw ?? '')
    .split('|')
    .map((b) => b.trim())
    .filter((b) => b.length > 0)
  if (barcodePieces.length === 0) return null

  let valid = true
  const seenKeys = new Set<string>()
  for (const b of barcodePieces) {
    if (isScientificNotation(b)) {
      pushScientificNotation(rn, 'barcode', col)
      valid = false
      continue
    }
    if (b.length > BARCODE_MAX_LENGTH) {
      col.push(rn, 'barcode', 'INVALID_FORMAT', 'import.error.invalidFormat')
      valid = false
    }
    const key = barcodeKey(b)
    if (seenKeys.has(key)) {
      col.push(rn, 'barcode', 'DUPLICATE_BARCODE', 'import.error.duplicateBarcode')
      valid = false
    }
    seenKeys.add(key)
  }
  if (barcodePieces.length > MAX_BARCODES_PER_SKU_UOM) {
    col.push(rn, 'barcode', 'BARCODE_LIMIT', 'import.error.barcodeLimit')
    valid = false
  }
  return valid ? barcodePieces : false
}

type CatalogCells = ReturnType<typeof parseCsv<CatalogCsvCol>>['rows'][number]['cells']

function parseCatalogCsv(csvText: string) {
  try {
    return parseCsv<CatalogCsvCol>(csvText, {
      aliases: CATALOG_CSV_ALIASES,
      requiredColumns: ['category', 'product_code', 'product_name', 'base_uom'],
    })
  } catch (err) {
    if (err instanceof CsvImportError) {
      throw new AppError('VALIDATION_FAILED', csvImportErrorMessage(err), { params: err.params })
    }
    throw err
  }
}

function pushRequired(rn: number, column: string, col: ErrorCollector): void {
  col.push(rn, column, 'REQUIRED', 'import.error.required')
}

function pushInvalidFormat(rn: number, column: string, col: ErrorCollector): void {
  col.push(rn, column, 'INVALID_FORMAT', 'import.error.invalidFormat')
}

function readCategory(cells: CatalogCells, rn: number, col: ErrorCollector): string[] {
  const segments = (cells.category?.trim() ?? '')
    .split('>')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
  if (segments.length === 0) {
    pushRequired(rn, 'category', col)
  } else if (segments.length > 2) {
    col.push(rn, 'category', 'CATEGORY_DEPTH', 'import.error.categoryDepth')
  } else if (segments.some((s) => s.length > 80)) {
    pushInvalidFormat(rn, 'category', col)
  }
  return segments
}

function readProductCode(cells: CatalogCells, mode: ImportMode, rn: number, col: ErrorCollector): string {
  const code = cells.product_code?.trim() ?? ''
  if (code.length === 0) {
    // Only "add" mode may leave the code empty; it is resolved after the variant label is known.
    if (mode === 'update') pushRequired(rn, 'product_code', col)
  } else if (isScientificNotation(code)) {
    pushScientificNotation(rn, 'product_code', col)
  } else if (!PRODUCT_CODE_RE.test(code)) {
    pushInvalidFormat(rn, 'product_code', col)
  }
  return code
}

function readProductName(cells: CatalogCells, rn: number, col: ErrorCollector): string {
  const name = cells.product_name?.trim() ?? ''
  if (name.length === 0) {
    pushRequired(rn, 'product_name', col)
  } else if (name.length > 160) {
    pushInvalidFormat(rn, 'product_name', col)
  }
  return name
}

function readProductType(cells: CatalogCells, rn: number, col: ErrorCollector): ProductType {
  const type = cells.type?.trim().toUpperCase() || 'RETAIL'
  if (type !== 'RETAIL' && type !== 'MENU_FNB') {
    pushInvalidFormat(rn, 'type', col)
  }
  // An unknown value never reaches a returned row: the error above rejects the whole row.
  return type as ProductType
}

function readBaseUom(cells: CatalogCells, rn: number, col: ErrorCollector): string {
  const code = (cells.base_uom?.trim() ?? '').toLowerCase()
  if (code.length === 0) {
    pushRequired(rn, 'base_uom', col)
  } else if (!/^[a-z0-9]{1,12}$/.test(code)) {
    pushInvalidFormat(rn, 'base_uom', col)
  }
  return code
}

function readVariantLabel(cells: CatalogCells, rn: number, col: ErrorCollector): string | null {
  const label = cells.variant_label?.trim() ?? ''
  if (label.length > 80) pushInvalidFormat(rn, 'variant_label', col)
  return label.length > 0 ? label : null
}

/**
 * Settles the product code and the SKU code together, because an empty one is either
 * filled from the other or generated at commit (BR-CAT-023, BR-CAT-051).
 */
function readCodes(
  cells: CatalogCells,
  given: { productCode: string; variantLabel: string | null; mode: ImportMode },
  rn: number,
  col: ErrorCollector,
): { productCode: string; skuCode: string; autoProductCode: boolean; skuDerived: boolean } {
  const { variantLabel, mode } = given
  const rawSkuCode = cells.sku_code?.trim() ?? ''
  let productCode = given.productCode
  let autoProductCode = false
  if (productCode.length === 0 && mode === 'add') {
    if (variantLabel === null && rawSkuCode.length > 0) {
      // One "Code" field (BR-CAT-023): a plain product's SKU code doubles as its product code.
      productCode = rawSkuCode
      // Scientific notation is reported once, below, on sku_code.
      if (!isScientificNotation(productCode) && !PRODUCT_CODE_RE.test(productCode)) {
        pushInvalidFormat(rn, 'sku_code', col)
      }
    } else {
      autoProductCode = true
    }
  }

  let skuCode = rawSkuCode
  let skuDerived = false
  if (skuCode.length === 0) {
    if (variantLabel === null) {
      skuCode = productCode
      skuDerived = true
    } else if (mode === 'add') {
      skuDerived = true
    } else {
      pushRequired(rn, 'sku_code', col)
    }
  }
  if (isScientificNotation(rawSkuCode)) {
    pushScientificNotation(rn, 'sku_code', col)
  } else if (skuCode.length > 0 && !isScientificNotation(skuCode) && !SKU_CODE_RE.test(skuCode)) {
    pushInvalidFormat(rn, 'sku_code', col)
  }
  const damaged = isScientificNotation(skuCode) || isScientificNotation(productCode)
  if (!damaged && variantLabel === null && skuCode.length > 0 && skuCode !== productCode) {
    col.push(rn, 'sku_code', 'SKU_CODE_MISMATCH', 'import.error.skuCodeMustMatchProduct')
  }
  return { productCode, skuCode, autoProductCode, skuDerived }
}

function readDefaultPrice(cells: CatalogCells, rn: number, col: ErrorCollector): number | null {
  const raw = cells.default_price?.trim() ?? ''
  if (raw.length === 0) return null
  if (!INTEGER_RE.test(raw)) {
    pushInvalidFormat(rn, 'default_price', col)
    return null
  }
  const price = Number(raw)
  if (!Number.isSafeInteger(price) || price < 0) {
    col.push(rn, 'default_price', 'PRICE_RANGE', 'import.error.priceRange')
    return null
  }
  return price
}

/** Y/N cell; an empty cell means `fallback`. */
function readFlag(
  cells: CatalogCells,
  column: 'taxable' | 'track_stock' | 'open_price' | 'active',
  fallback: boolean,
  rn: number,
  col: ErrorCollector,
): boolean {
  const value = parseBoolYN(cells[column], fallback)
  if (value === null) pushInvalidFormat(rn, column, col)
  return value ?? fallback
}

function readSellable(
  cells: CatalogCells,
  productType: ProductType,
  rn: number,
  col: ErrorCollector,
): boolean | null {
  const raw = cells.sellable?.trim() ?? ''
  if (raw.length === 0) return null
  const value = parseBoolYN(raw, true)
  if (value === null) {
    pushInvalidFormat(rn, 'sellable', col)
  } else if (value === false && productType === 'MENU_FNB') {
    col.push(rn, 'sellable', 'SELLABLE_RETAIL_ONLY', 'import.error.sellableRetailOnly')
  }
  return value
}

function readTaxCode(cells: CatalogCells, rn: number, col: ErrorCollector): 'PPN' | 'PB1' | null {
  const raw = cells.tax_code?.trim().toUpperCase() ?? ''
  if (raw.length === 0) return null
  if (raw === 'PPN' || raw === 'PB1') return raw
  pushInvalidFormat(rn, 'tax_code', col)
  return null
}

/** Validates one row. All of its errors go to `col`; returns null when there is at least one. */
function validateCatalogRow(
  cells: CatalogCells,
  rn: number,
  mode: ImportMode,
  col: ErrorCollector,
): ValidatedCatalogCsvRow | null {
  const errorsBefore = col.totalErrors
  // Keep this order: it is the order in which errors are listed for the user.
  const categorySegments = readCategory(cells, rn, col)
  const productCodeCell = readProductCode(cells, mode, rn, col)
  const productName = readProductName(cells, rn, col)
  const productType = readProductType(cells, rn, col)
  const baseUomCode = readBaseUom(cells, rn, col)
  const variantLabel = readVariantLabel(cells, rn, col)
  const codes = readCodes(cells, { productCode: productCodeCell, variantLabel, mode }, rn, col)
  const barcodes = validateBarcodeCell(cells.barcode, rn, col)
  const defaultPrice = readDefaultPrice(cells, rn, col)
  const taxable = readFlag(cells, 'taxable', true, rn, col)
  const trackStock = readFlag(cells, 'track_stock', true, rn, col)
  const isOpenPrice = readFlag(cells, 'open_price', false, rn, col)
  const isActive = readFlag(cells, 'active', true, rn, col)
  const isSellable = readSellable(cells, productType, rn, col)
  const taxCode = readTaxCode(cells, rn, col)

  if (barcodes === false || col.totalErrors > errorsBefore) return null
  return {
    rowNumber: rn,
    categorySegments,
    productName,
    productType,
    baseUomCode,
    variantLabel,
    ...codes,
    barcodes,
    defaultPrice,
    taxable,
    trackStock,
    isOpenPrice,
    isActive,
    isSellable,
    taxCode,
  }
}

/**
 * Pure row-level parser/validator for catalog CSV rows (structural + format checks).
 * Separated from DB lookups so unit tests can verify error tables cleanly without Postgres.
 */
export function parseAndValidateCatalogCsvRows(csvText: string, mode: ImportMode): {
  headers: string[]
  warnings: string[]
  rows: ValidatedCatalogCsvRow[]
  rawRows: Array<{ rowNumber: number; raw: string[] }>
  errors: RowError[]
  totalErrors: number
} {
  const parsed = parseCatalogCsv(csvText)
  const col = createErrorCollector()
  const rows = parsed.rows.flatMap(
    (row) => validateCatalogRow(row.cells, row.rowNumber, mode, col) ?? [],
  )
  return {
    headers: parsed.headers,
    warnings: parsed.warnings,
    rows,
    rawRows: parsed.rows.map((r) => ({ rowNumber: r.rowNumber, raw: r.raw })),
    errors: col.errors,
    totalErrors: col.totalErrors,
  }
}
