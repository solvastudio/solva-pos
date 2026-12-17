import {
  CSV_IMPORT_MAX_BYTES,
  CSV_IMPORT_MAX_CELL_LENGTH,
  CSV_IMPORT_MAX_DATA_ROWS,
} from '../../domain/csv-columns'
import { unwrapCsvFormulaEscape } from './csv-safe'

export const CSV_MAX_BYTES = CSV_IMPORT_MAX_BYTES
export const CSV_MAX_DATA_ROWS = CSV_IMPORT_MAX_DATA_ROWS
export const CSV_MAX_COLUMNS = 30
export const CSV_MAX_CELL_LENGTH = CSV_IMPORT_MAX_CELL_LENGTH

export type CsvImportErrorCode =
  | 'LIMIT_EXCEEDED'
  | 'EMPTY_FILE'
  | 'INVALID_CSV'
  | 'MISSING_HEADER'
  | 'INVALID_ENCODING'

export class CsvImportError extends Error {
  constructor(
    public readonly code: CsvImportErrorCode,
    message: string,
    public readonly params?: Record<string, string>,
  ) {
    super(message)
    this.name = 'CsvImportError'
  }
}

/** Message for the admin UI: an i18n key where one exists, otherwise `CODE: detail`. */
export function csvImportErrorMessage(err: CsvImportError): string {
  return err.code === 'INVALID_ENCODING' ? 'admin.import.notUtf8' : `${err.code}: ${err.message}`
}

export interface ParsedCsvRow {
  rowNumber: number
  cells: Record<string, string>
}

export interface ParseCsvOptions<K extends string = string> {
  aliases: Readonly<Record<string, K>>
  requiredColumns?: readonly K[]
  maxBytes?: number
  maxRows?: number
  maxColumns?: number
  maxCellLength?: number
  /** When false, unknown headers are returned in `unmappedColumns` without a warning (matrix files). Default true. */
  warnUnknownHeaders?: boolean
}

export interface ParseCsvResult<K extends string = string> {
  delimiter: ',' | ';'
  headers: string[]
  warnings: string[]
  /** Headers that matched no alias, with their 0-based column index (trimmed text). */
  unmappedColumns: Array<{ index: number; header: string }>
  rows: Array<{ rowNumber: number; cells: Partial<Record<K, string>>; raw: string[] }>
}

export function normalizeCsvHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
}

function detectDelimiterFromHeader(text: string): ',' | ';' {
  let inQuotes = false
  let commas = 0
  let semis = 0

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i += 1
      } else {
        inQuotes = !inQuotes
      }
      continue
    }
    if (!inQuotes && (ch === '\n' || ch === '\r')) {
      break
    }
    if (!inQuotes) {
      if (ch === ',') commas += 1
      else if (ch === ';') semis += 1
    }
  }
  return semis > commas ? ';' : ','
}

function isBlankRecord(row: readonly string[]): boolean {
  return row.every((cell) => cell.trim() === '')
}

function parseRawRecords(
  input: string,
  delimiter: ',' | ';',
  limits: { maxRows: number; maxColumns: number; maxCellLength: number },
): string[][] {
  const records: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  let justClosedQuote = false

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          inQuotes = false
          justClosedQuote = true
        }
      } else {
        field += ch
      }
      if (field.length > limits.maxCellLength) {
        throw new CsvImportError(
          'LIMIT_EXCEEDED',
          `Cell length exceeds maximum ${limits.maxCellLength} characters (row ${records.length + 1})`,
        )
      }
      continue
    }

    if (ch === '"') {
      if (field.length === 0 && !justClosedQuote) {
        inQuotes = true
      } else {
        throw new CsvImportError(
          'INVALID_CSV',
          `Unexpected quote inside unquoted field at row ${records.length + 1}`,
        )
      }
      continue
    }

    justClosedQuote = false

    if (ch === delimiter) {
      row.push(field)
      if (row.length >= limits.maxColumns) {
        throw new CsvImportError(
          'LIMIT_EXCEEDED',
          `Column count exceeds maximum ${limits.maxColumns} columns`,
        )
      }
      field = ''
      continue
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && input[i + 1] === '\n') {
        i += 1
      }
      row.push(field)
      field = ''
      // Ignore blank lines, including delimiter-only lines (`,,,`) that spreadsheet apps write
      if (!isBlankRecord(row)) {
        records.push(row)
        if (records.length - 1 > limits.maxRows) {
          throw new CsvImportError(
            'LIMIT_EXCEEDED',
            `Row count exceeds maximum ${limits.maxRows} data rows`,
          )
        }
      }
      row = []
      continue
    }

    field += ch
    if (field.length > limits.maxCellLength) {
      throw new CsvImportError(
        'LIMIT_EXCEEDED',
        `Cell length exceeds maximum ${limits.maxCellLength} characters (row ${records.length + 1})`,
      )
    }
  }

  if (inQuotes) {
    throw new CsvImportError('INVALID_CSV', 'Unclosed quoted field at end of CSV')
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field)
    if (!isBlankRecord(row)) {
      records.push(row)
      if (records.length - 1 > limits.maxRows) {
        throw new CsvImportError(
          'LIMIT_EXCEEDED',
          `Row count exceeds maximum ${limits.maxRows} data rows`,
        )
      }
    }
  }

  return records
}

/**
 * Dependency-free RFC 4180 CSV parser supporting BOM stripping, `,`/`;` auto-detection,
 * quoted multiline cells, `""` escapes, size/row/column/cell limits, and header alias mapping.
 */
export function parseCsv<K extends string>(
  rawText: string,
  opts: ParseCsvOptions<K>,
): ParseCsvResult<K> {
  const maxBytes = opts.maxBytes ?? CSV_MAX_BYTES
  const maxRows = opts.maxRows ?? CSV_MAX_DATA_ROWS
  const maxColumns = opts.maxColumns ?? CSV_MAX_COLUMNS
  const maxCellLength = opts.maxCellLength ?? CSV_MAX_CELL_LENGTH

  const byteLen = Buffer.byteLength(rawText, 'utf8')
  if (byteLen > maxBytes) {
    throw new CsvImportError(
      'LIMIT_EXCEEDED',
      `CSV size (${byteLen} bytes) exceeds maximum ${maxBytes} bytes`,
    )
  }

  const cleanText = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText
  // U+FFFD is what a UTF-8 decoder leaves behind for bytes it cannot read (ANSI or XLSX uploads).
  const unreadableAt = cleanText.indexOf('\uFFFD')
  if (unreadableAt >= 0) {
    const line = cleanText.slice(0, unreadableAt).split('\n').length
    throw new CsvImportError('INVALID_ENCODING', 'CSV file is not valid UTF-8', { line: String(line) })
  }
  if (cleanText.trim().length === 0) {
    throw new CsvImportError('EMPTY_FILE', 'CSV file is empty')
  }

  const delimiter = detectDelimiterFromHeader(cleanText)
  const records = parseRawRecords(cleanText, delimiter, {
    maxRows,
    maxColumns,
    maxCellLength,
  })
  if (records.length === 0) {
    throw new CsvImportError('EMPTY_FILE', 'CSV header row is missing')
  }

  const rawHeaders = records[0]!
  if (rawHeaders.length > maxColumns) {
    throw new CsvImportError('LIMIT_EXCEEDED', `Column count exceeds maximum ${maxColumns}`)
  }

  const warnings: string[] = []
  const unmappedColumns: Array<{ index: number; header: string }> = []
  const mappedHeaders: Array<K | null> = []
  const presentCanonical = new Set<K>()

  for (let colIdx = 0; colIdx < rawHeaders.length; colIdx += 1) {
    const h = rawHeaders[colIdx]!
    const norm = normalizeCsvHeader(h)
    const canonical = Object.hasOwn(opts.aliases, norm) ? opts.aliases[norm]! : null
    if (canonical === null) {
      unmappedColumns.push({ index: colIdx, header: unwrapCsvFormulaEscape(h).trim() })
      if (opts.warnUnknownHeaders !== false) {
        warnings.push(`Unknown column ignored: "${h.trim()}"`)
      }
      mappedHeaders.push(null)
    } else if (presentCanonical.has(canonical)) {
      warnings.push(`Duplicate column ignored: "${h.trim()}"`)
      mappedHeaders.push(null)
    } else {
      presentCanonical.add(canonical)
      mappedHeaders.push(canonical)
    }
  }

  for (const req of opts.requiredColumns ?? []) {
    if (!presentCanonical.has(req)) {
      throw new CsvImportError('MISSING_HEADER', `Missing required column: ${req}`)
    }
  }

  const dataRecords = records.slice(1)
  const rows: Array<{ rowNumber: number; cells: Partial<Record<K, string>>; raw: string[] }> = []
  for (let i = 0; i < dataRecords.length; i += 1) {
    const rec = dataRecords[i]!
    const cells: Partial<Record<K, string>> = {}
    for (let colIdx = 0; colIdx < mappedHeaders.length; colIdx += 1) {
      const canonical = mappedHeaders[colIdx]
      if (!canonical) continue
      const rawCell = rec[colIdx] ?? ''
      cells[canonical] = unwrapCsvFormulaEscape(rawCell).trim()
    }
    const raw = rawHeaders.map((_, idx) => rec[idx] ?? '')
    rows.push({
      rowNumber: i + 2, // 1-indexed with header at row 1
      cells,
      raw,
    })
  }

  return {
    delimiter,
    headers: rawHeaders.map((h) => h.trim()),
    warnings,
    unmappedColumns,
    rows,
  }
}

/** Reads a cell of an unmapped column the same way mapped cells are read (formula escape removed, trimmed). */
export function readRawCell(raw: readonly string[], index: number): string {
  return unwrapCsvFormulaEscape(raw[index] ?? '').trim()
}
