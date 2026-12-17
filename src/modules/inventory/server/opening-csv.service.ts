import '@tanstack/react-start/server-only'
import { CsvImportError, parseCsv } from '~/modules/catalog/public'
import { requireActorPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { withTenant } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { loadSkuUnitsByCode } from './csv-sku-lookup'
import type { OpeningLineInput } from './opening.service'

const ALIASES = {
  sku: 'sku',
  sku_code: 'sku',
  kode_sku: 'sku',
  unit: 'unit',
  satuan: 'unit',
  physical_qty: 'qty',
  stok_fisik: 'qty',
  unit_price: 'price',
  harga_modal: 'price',
  free: 'free',
  gratis: 'free',
} as const

const QTY_RE = /^\d+(\.\d{1,4})?$/
const PRICE_RE = /^\d{1,12}$/
/** Accepted values of the "free" column, lower case. */
export const YES = ['ya', 'yes', '1', 'true']
export const NO = ['', 'tidak', 'no', '0', 'false']

export interface CsvRowError {
  readonly row: number
  /** i18n key. */
  readonly key: string
}

export interface ParsedOpeningCsv {
  readonly lines: readonly OpeningLineInput[]
  readonly errors: readonly CsvRowError[]
}

/** Turns an uploaded file into opening balance form lines. Writes nothing. */
export async function parseOpeningCsv(actor: IdentityAuthActor, input: { csv: string }): Promise<ParsedOpeningCsv> {
  requireActorPermission(actor, 'inventory.cost_adjust')
  let parsed
  try {
    // 200 = the line limit of one document.
    parsed = parseCsv(input.csv, { aliases: ALIASES, requiredColumns: ['sku', 'qty'], maxRows: 200 })
  } catch (err) {
    if (err instanceof CsvImportError) {
      if (err.code === 'INVALID_ENCODING') throw new AppError('VALIDATION_FAILED', 'admin.import.notUtf8', { params: err.params })
      throw new AppError('VALIDATION_FAILED', 'admin.stock.csv.fileInvalid', { params: { detail: err.message } })
    }
    throw err
  }

  return withTenant(actor.tenantId, async (tx) => {
    const find = await loadSkuUnitsByCode(
      tx,
      actor.tenantId,
      parsed.rows.map((r) => r.cells.sku ?? ''),
    )
    const lines: OpeningLineInput[] = []
    const errors: CsvRowError[] = []
    for (const { rowNumber, cells } of parsed.rows) {
      const fail = (key: string) => errors.push({ row: rowNumber, key: `admin.stock.csv.${key}` })
      const unit = find(cells.sku ?? '', cells.unit ?? '')
      const qty = cells.qty ?? ''
      const price = cells.price ?? ''
      const free = (cells.free ?? '').toLowerCase()
      if (unit === 'SKU_UNKNOWN') fail('skuUnknown')
      else if (unit === 'UNIT_UNKNOWN') fail('unitUnknown')
      else if (!QTY_RE.test(qty)) fail('qtyInvalid')
      else if (price !== '' && !PRICE_RE.test(price)) fail('priceInvalid')
      else if (!YES.includes(free) && !NO.includes(free)) fail('freeInvalid')
      else {
        const isFree = YES.includes(free)
        lines.push({
          ...unit,
          physicalQty: qty,
          unitPrice: isFree || price === '' ? null : Number(price),
          isFree,
        })
      }
    }
    return { lines, errors }
  })
}
