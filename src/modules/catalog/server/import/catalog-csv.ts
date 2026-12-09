import '@tanstack/react-start/server-only'
import { AppError } from '~/server/error-classify'
import { BARCODE_MAX_LENGTH, MAX_BARCODES_PER_SKU_UOM, barcodeKey } from '../../domain/barcode'
import {
  CATALOG_CSV_COLUMNS,
  type CatalogCsvColumn,
  type ImportMode,
} from '../../domain/csv-columns'
import type { ProductType } from '../../shared'
import { CsvImportError, parseCsv } from '../csv/parse-csv'
import { MAX_REPORTED_ROW_ERRORS, type ImportRowErrorCode, type RowError } from './types'

/** Kept as an alias so existing call sites compile; English header names only (BR-CAT-036). */
export type CatalogCsvCol = CatalogCsvColumn

/** Header lookup: exact English names only. Indonesian headers are rejected (EC-154). */
export const CATALOG_CSV_ALIASES: Readonly<Record<string, CatalogCsvCol>> = Object.fromEntries(
  CATALOG_CSV_COLUMNS.map((c) => [c, c]),
) as Record<string, CatalogCsvCol>

const PRODUCT_CODE_RE = /^[A-Za-z0-9\-_.]{1,30}$/
const SKU_CODE_RE = /^[A-Za-z0-9\-_.]{1,40}$/
const INTEGER_RE = /^-?\d+$/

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
}

export interface ErrorCollector {
  errors: RowError[]
  totalErrors: number
  /** Every error per CSV row (not capped), used for the downloadable error file. */
  byRow: Map<number, Array<{ column: string; messageKey: string }>>
  push(row: number, column: string, code: ImportRowErrorCode, messageKey: string): void
}

export function createErrorCollector(): ErrorCollector {
  const errors: RowError[] = []
  const byRow = new Map<number, Array<{ column: string; messageKey: string }>>()
  let totalErrors = 0
  return {
    errors,
    byRow,
    get totalErrors() {
      return totalErrors
    },
    push(row, column, code, messageKey) {
      totalErrors += 1
      if (errors.length < MAX_REPORTED_ROW_ERRORS) {
        errors.push({ row, column, code, messageKey })
      }
      const list = byRow.get(row)
      if (list) {
        list.push({ column, messageKey })
      } else {
        byRow.set(row, [{ column, messageKey }])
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
  let parsed: ReturnType<typeof parseCsv<CatalogCsvCol>>
  try {
    parsed = parseCsv<CatalogCsvCol>(csvText, {
      aliases: CATALOG_CSV_ALIASES,
      requiredColumns: ['category', 'product_code', 'product_name', 'base_uom'],
    })
  } catch (err) {
    if (err instanceof CsvImportError) {
      throw new AppError('VALIDATION_FAILED', `${err.code}: ${err.message}`)
    }
    throw err
  }

  const col = createErrorCollector()
  const rows: ValidatedCatalogCsvRow[] = []

  for (const rawRow of parsed.rows) {
    const c = rawRow.cells
    const rn = rawRow.rowNumber
    let rowOk = true

    const rawCat = c.category?.trim() ?? ''
    const categorySegments = rawCat
      .split('>')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
    if (categorySegments.length === 0) {
      col.push(rn, 'category', 'REQUIRED', 'import.error.required')
      rowOk = false
    } else if (categorySegments.length > 2) {
      col.push(rn, 'category', 'CATEGORY_DEPTH', 'import.error.categoryDepth')
      rowOk = false
    } else if (categorySegments.some((s) => s.length > 80)) {
      col.push(rn, 'category', 'INVALID_FORMAT', 'import.error.invalidFormat')
      rowOk = false
    }

    let productCode = c.product_code?.trim() ?? ''
    if (productCode.length === 0) {
      // Only "add" mode may leave the code empty; it is resolved after the variant label is known.
      if (mode === 'update') {
        col.push(rn, 'product_code', 'REQUIRED', 'import.error.required')
        rowOk = false
      }
    } else if (!PRODUCT_CODE_RE.test(productCode)) {
      col.push(rn, 'product_code', 'INVALID_FORMAT', 'import.error.invalidFormat')
      rowOk = false
    }

    const productName = c.product_name?.trim() ?? ''
    if (productName.length === 0) {
      col.push(rn, 'product_name', 'REQUIRED', 'import.error.required')
      rowOk = false
    } else if (productName.length > 160) {
      col.push(rn, 'product_name', 'INVALID_FORMAT', 'import.error.invalidFormat')
      rowOk = false
    }

    const rawType = c.type?.trim().toUpperCase() || 'RETAIL'
    if (rawType !== 'RETAIL' && rawType !== 'MENU_FNB') {
      col.push(rn, 'type', 'INVALID_FORMAT', 'import.error.invalidFormat')
      rowOk = false
    }

    const baseUomCode = (c.base_uom?.trim() ?? '').toLowerCase()
    if (baseUomCode.length === 0) {
      col.push(rn, 'base_uom', 'REQUIRED', 'import.error.required')
      rowOk = false
    } else if (!/^[a-z0-9]{1,12}$/.test(baseUomCode)) {
      col.push(rn, 'base_uom', 'INVALID_FORMAT', 'import.error.invalidFormat')
      rowOk = false
    }

    const rawVariant = c.variant_label?.trim() ?? ''
    const variantLabel = rawVariant.length > 0 ? rawVariant : null
    if (variantLabel !== null && variantLabel.length > 80) {
      col.push(rn, 'variant_label', 'INVALID_FORMAT', 'import.error.invalidFormat')
      rowOk = false
    }

    const rawSkuCode = c.sku_code?.trim() ?? ''
    let autoProductCode = false
    if (productCode.length === 0 && mode === 'add') {
      if (variantLabel === null && rawSkuCode.length > 0) {
        // One "Code" field (BR-CAT-023): a plain product's SKU code doubles as its product code.
        productCode = rawSkuCode
        if (!PRODUCT_CODE_RE.test(productCode)) {
          col.push(rn, 'sku_code', 'INVALID_FORMAT', 'import.error.invalidFormat')
          rowOk = false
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
        col.push(rn, 'sku_code', 'REQUIRED', 'import.error.required')
        rowOk = false
      }
    }
    if (skuCode.length > 0 && !SKU_CODE_RE.test(skuCode)) {
      col.push(rn, 'sku_code', 'INVALID_FORMAT', 'import.error.invalidFormat')
      rowOk = false
    }
    if (variantLabel === null && skuCode.length > 0 && skuCode !== productCode) {
      col.push(rn, 'sku_code', 'SKU_CODE_MISMATCH', 'import.error.skuCodeMustMatchProduct')
      rowOk = false
    }

    const barcodeResult = validateBarcodeCell(c.barcode, rn, col)
    if (barcodeResult === false) {
      rowOk = false
    }
    const barcodes = barcodeResult === false ? null : barcodeResult

    let defaultPrice: number | null = null
    const rawPrice = c.default_price?.trim() ?? ''
    if (rawPrice.length > 0) {
      if (!INTEGER_RE.test(rawPrice)) {
        col.push(rn, 'default_price', 'INVALID_FORMAT', 'import.error.invalidFormat')
        rowOk = false
      } else {
        const n = Number(rawPrice)
        if (!Number.isSafeInteger(n) || n < 0) {
          col.push(rn, 'default_price', 'PRICE_RANGE', 'import.error.priceRange')
          rowOk = false
        } else {
          defaultPrice = n
        }
      }
    }

    const taxable = parseBoolYN(c.taxable, true)
    if (taxable === null) {
      col.push(rn, 'taxable', 'INVALID_FORMAT', 'import.error.invalidFormat')
      rowOk = false
    }
    const trackStock = parseBoolYN(c.track_stock, true)
    if (trackStock === null) {
      col.push(rn, 'track_stock', 'INVALID_FORMAT', 'import.error.invalidFormat')
      rowOk = false
    }
    const isOpenPrice = parseBoolYN(c.open_price, false)
    if (isOpenPrice === null) {
      col.push(rn, 'open_price', 'INVALID_FORMAT', 'import.error.invalidFormat')
      rowOk = false
    }
    const isActive = parseBoolYN(c.active, true)
    if (isActive === null) {
      col.push(rn, 'active', 'INVALID_FORMAT', 'import.error.invalidFormat')
      rowOk = false
    }
    let isSellable: boolean | null = null
    const rawSellable = c.sellable?.trim() ?? ''
    if (rawSellable.length > 0) {
      const v = parseBoolYN(rawSellable, true)
      if (v === null) {
        col.push(rn, 'sellable', 'INVALID_FORMAT', 'import.error.invalidFormat')
        rowOk = false
      } else if (v === false && rawType === 'MENU_FNB') {
        col.push(rn, 'sellable', 'SELLABLE_RETAIL_ONLY', 'import.error.sellableRetailOnly')
        rowOk = false
      } else {
        isSellable = v
      }
    }

    if (rowOk && taxable !== null && trackStock !== null && isOpenPrice !== null && isActive !== null) {
      rows.push({
        rowNumber: rn,
        categorySegments,
        productCode,
        productName,
        productType: rawType as ProductType,
        baseUomCode,
        skuCode,
        autoProductCode,
        skuDerived,
        variantLabel,
        barcodes,
        defaultPrice,
        taxable,
        trackStock,
        isOpenPrice,
        isActive,
        isSellable,
      })
    }
  }

  return {
    headers: parsed.headers,
    warnings: parsed.warnings,
    rows,
    rawRows: parsed.rows.map((r) => ({ rowNumber: r.rowNumber, raw: r.raw })),
    errors: col.errors,
    totalErrors: col.totalErrors,
  }
}
