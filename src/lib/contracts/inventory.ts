import { z } from 'zod'
import { DISCOUNT_TYPE } from './enums'

/**
 * Input contracts for inventory documents. Quantities are sent as decimal strings (BR-UOM-005);
 * money as integer rupiah (BR-MNY-*). Business dates are `YYYY-MM-DD`.
 */

const uuid = z.string().uuid()
const businessDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'admin.stock.err.dateInvalid')
const qtyString = z.string().trim().regex(/^\d+(\.\d{1,4})?$/, 'admin.stock.err.qtyInvalid')
const moneyInt = z.number().int().min(0).max(999_999_999_999)
const percentString = z.string().trim().regex(/^\d{1,3}(\.\d{1,4})?$/)
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional()

export const grLineSchema = z.object({
  skuId: uuid,
  uomId: uuid,
  /** Paid quantity in the line UOM (may be 0 for a bonus-only line). */
  qty: qtyString,
  qtyBonus: qtyString.optional(),
  unitCost: moneyInt.nullable().optional(),
  lineValue: moneyInt.nullable().optional(),
  discountType: z.enum(DISCOUNT_TYPE).nullable().optional(),
  discountPct: percentString.nullable().optional(),
  discountInput: moneyInt.nullable().optional(),
  /** Defaults to the product's `taxable` flag when omitted. */
  taxable: z.boolean().nullable().optional(),
  manualDocDiscountAlloc: moneyInt.nullable().optional(),
  manualChargeAlloc: moneyInt.nullable().optional(),
})

export const grChargeSchema = z.object({
  label: z.string().trim().min(1).max(60),
  amount: moneyInt,
})

export const grDraftSchema = z.object({
  id: uuid.optional(),
  outletId: uuid,
  supplierId: uuid,
  supplierRef: optionalText(60),
  noInvoiceReason: optionalText(200),
  supplierInvoiceDate: businessDate.nullable().optional(),
  note: optionalText(500),
  docDiscountType: z.enum(DISCOUNT_TYPE).nullable().optional(),
  docDiscountPct: percentString.nullable().optional(),
  docDiscountInput: moneyInt.nullable().optional(),
  charges: z.array(grChargeSchema).max(20).optional(),
  ppnAmount: moneyInt.optional(),
  pricesIncludePpn: z.boolean().optional(),
  allocMode: z.enum(['AUTO', 'MANUAL']).optional(),
  lines: z.array(grLineSchema).min(1).max(200),
})

export const grHeaderCorrectionSchema = z.object({
  id: uuid,
  supplierId: uuid,
  supplierRef: optionalText(60),
  noInvoiceReason: optionalText(200),
  supplierInvoiceDate: businessDate.nullable().optional(),
  note: optionalText(500),
})

const signedQtyString = z.string().trim().regex(/^-?\d+(\.\d{1,4})?$/, 'admin.stock.err.qtyInvalid')
const signedMoneyInt = z.number().int().min(-999_999_999_999).max(999_999_999_999)

export const graLineSchema = z.object({
  grLineId: uuid,
  qtyDelta: signedQtyString.optional(),
  qtyBonusDelta: signedQtyString.optional(),
  qtyMode: z.enum(['UNIT_PRICE', 'TOTAL']).nullable().optional(),
  valueDelta: signedMoneyInt.optional(),
  ppnDelta: signedMoneyInt.optional(),
})

export const graDraftSchema = z.object({
  id: uuid.optional(),
  goodsReceiptId: uuid,
  reason: z.enum(['BIAYA_SUSULAN', 'REBATE', 'KOREKSI_HARGA', 'KOREKSI_PPN', 'KOREKSI_QTY']),
  note: z.string().trim().max(500).nullable().optional(),
  lines: z.array(graLineSchema).min(1).max(200),
})

export const goodsReceiptIdSchema = z.object({ goodsReceiptId: uuid })

export const idSchema = z.object({ id: uuid })

export const STOCK_DOC_KINDS = ['GR', 'GRA', 'GRR', 'ADJ', 'TRANSFER', 'STOCKTAKE', 'PRODUCTION'] as const
export type StockDocKind = (typeof STOCK_DOC_KINDS)[number]

export const cancelStockDocSchema = z.object({
  kind: z.enum(STOCK_DOC_KINDS),
  id: uuid,
  reason: z.string().max(400),
})
export type CancelStockDocInput = z.infer<typeof cancelStockDocSchema>

export const transferDraftSchema = z.object({
  id: uuid.optional(),
  fromOutletId: uuid,
  toOutletId: uuid,
  businessDate,
  note: z.string().trim().max(500).nullable().optional(),
  lines: z
    .array(z.object({ skuId: uuid, uomId: uuid, qtyInput: qtyString }))
    .min(1)
    .max(200),
})

export const transferReceiveSchema = z.object({
  id: uuid,
  lines: z.array(z.object({ lineId: uuid, qtyReceivedBase: qtyString })).min(1).max(200),
  closeReasonCode: z.string().trim().min(1).max(40).nullable().optional(),
  closeReasonText: z.string().trim().max(200).nullable().optional(),
})

export const stocktakeCreateSchema = z
  .object({
    outletId: uuid,
    businessDate,
    scope: z.enum(['ALL', 'SELECTED']),
    skuIds: z.array(uuid).max(2000).optional(),
  })
  .refine((v) => v.scope === 'ALL' || (v.skuIds?.length ?? 0) > 0, {
    message: 'admin.stock.err.pickOneSku',
    path: ['skuIds'],
  })

export const stocktakeCountsSchema = z.object({
  id: uuid,
  counts: z.array(z.object({ lineId: uuid, countedQty: qtyString })).min(1).max(2000),
})

export const supplierSchema = z.object({
  id: uuid.optional(),
  name: z.string().trim().min(1).max(120),
  contact: z.string().trim().max(200).nullable().optional(),
  isPkp: z.boolean().optional(),
})

export const outletIdSchema = z.object({ outletId: uuid })

export const r02FilterSchema = z.object({
  outletId: uuid.optional(),
  categoryId: uuid.optional(),
  onlyNegative: z.boolean().optional(),
  onlyInTransit: z.boolean().optional(),
  availability: z.enum(['ALL', 'AVAILABLE', 'UNAVAILABLE']).optional(),
})

export const stockCardQuerySchema = z
  .object({
    outletId: uuid,
    skuId: uuid,
    /** Both or neither; without them the server uses the last 7 business days of the outlet. */
    from: businessDate.optional(),
    to: businessDate.optional(),
    /** 0-based page index; 100 rows per page. */
    page: z.number().int().min(0).max(10_000).optional(),
  })
  .refine((v) => (v.from === undefined) === (v.to === undefined), {
    message: 'admin.stock.err.dateInvalid',
    path: ['from'],
  })

export const grrLineSchema = z.object({
  grLineId: uuid,
  /** Quantity in the GR line UOM. */
  qty: qtyString,
})

export const grrDraftSchema = z.object({
  id: uuid.optional(),
  goodsReceiptId: uuid,
  /** null/omitted = use the proportional prefill (PKP only). */
  ppnAmount: moneyInt.nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  lines: z.array(grrLineSchema).min(1).max(200),
})

const adjReason = z.enum([
  'RUSAK',
  'KEDALUWARSA',
  'KONSUMSI_INTERNAL',
  'SAMPEL_PROMO',
  'HILANG',
  'DITEMUKAN',
  'LAINNYA',
  'KOREKSI_PRODUKSI',
])

export const adjLineSchema = z.object({
  skuId: uuid,
  uomId: uuid,
  /** Ignored for menu lines: the server recomputes it from the recipe. */
  qty: qtyString,
  direction: z.enum(['IN', 'OUT']).nullable().optional(),
  fromMenuSkuId: uuid.nullable().optional(),
  fromMenuPortions: qtyString.nullable().optional(),
})

export const adjDraftSchema = z.object({
  id: uuid.optional(),
  outletId: uuid,
  reason: adjReason,
  productionOrderId: uuid.nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  lines: z.array(adjLineSchema).min(1).max(500),
})

export const adjustableProductionOrdersSchema = z.object({ outletId: uuid })

export const menuWasteSchema = z.object({ menuSkuId: uuid, portions: qtyString })
export const menuWasteManySchema = z.object({ menus: z.array(menuWasteSchema).max(500) })

export const STOCK_DOC_PAGE_SIZE = 50

/** Number of business days in the default window of a stock document list (BR-STK-046). */
export const STOCK_DOC_DEFAULT_RANGE_DAYS = 30

/** The date window a document list used; `defaulted` is true when the caller gave no dates. */
export interface DocDateWindow {
  readonly dateFrom: string
  readonly dateTo: string
  readonly defaulted: boolean
}

export const stockDocListQuerySchema = z
  .object({
    outletId: uuid.optional(),
    q: z.string().max(100).optional(),
    status: z.enum(['DRAFT', 'POSTED', 'CANCELED', 'SENT', 'RECEIVED']).optional(),
    supplierId: uuid.optional(),
    dateFrom: businessDate.optional(),
    dateTo: businessDate.optional(),
    page: z.number().int().min(1).max(100000).default(1),
  })
  .refine((q) => (q.dateFrom === undefined) === (q.dateTo === undefined), {
    message: 'dateFrom and dateTo must be given together',
    path: ['dateTo'],
  })
export type StockDocListQuery = z.infer<typeof stockDocListQuerySchema>

export const openingLineSchema = z.object({
  skuId: uuid,
  uomId: uuid,
  /** Total quantity on the shelf right now, in the line unit (BR-STK-052). */
  physicalQty: qtyString,
  /** Price per line unit; null or 0 means not known yet. */
  unitPrice: moneyInt.nullable(),
  /** The goods really cost nothing. */
  isFree: z.boolean(),
})

export const openingBalanceSchema = z.object({
  /** Generated by the client so that a double click or a retry posts only once. */
  id: uuid,
  outletId: uuid,
  lines: z.array(openingLineSchema).min(1, 'admin.stock.err.docNeedsLine').max(200),
})

export const csvTextSchema = z.object({ csv: z.string().min(1).max(1_000_000) })

export const costFillSchema = z.object({
  skuId: uuid,
  uomId: uuid,
  /** Price per `uomId`; ignored when `isFree`. */
  unitPrice: moneyInt.nullable(),
  isFree: z.boolean(),
  /** null = every outlet where the cost is unknown (BR-HPP-019). */
  outletIds: z.array(uuid).min(1).max(200).nullable(),
})

export const costFillCorrectionSchema = z.object({
  fillId: uuid,
  uomId: uuid,
  unitPrice: moneyInt.nullable(),
  isFree: z.boolean(),
  reason: z.string().trim().min(1, 'validation.required').max(200),
})

export const productionBomItemSchema = z.object({
  ingredientSkuId: uuid,
  /** Base-unit quantity. */
  qty: qtyString,
})

export const productionBomSchema = z.object({
  id: uuid.optional(),
  outputSkuId: uuid,
  /** Standard yield in the base unit of the output SKU. */
  stdYieldQty: qtyString,
  note: z.string().trim().max(200).nullable().optional(),
  items: z.array(productionBomItemSchema).min(1).max(100),
})

export const productionLineSchema = z.object({
  skuId: uuid,
  /** Base-unit quantity actually used. */
  qty: qtyString,
  /** Snapshot of the BOM quantity (informational), base unit. */
  stdQty: qtyString.nullable().optional(),
})

export const productionDraftSchema = z.object({
  id: uuid.optional(),
  outletId: uuid,
  bomId: uuid.nullable().optional(),
  outputSkuId: uuid,
  /** Actual yield in the base unit of the output SKU. */
  outputQty: qtyString,
  /** Snapshot of the BOM standard yield (informational). */
  stdYieldQty: qtyString.nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  lines: z.array(productionLineSchema).min(1).max(100),
})
