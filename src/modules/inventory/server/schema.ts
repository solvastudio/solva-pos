import { sql } from 'drizzle-orm'
import { boolean, check, date, index, integer, pgTable, primaryKey, text, unique, uniqueIndex } from 'drizzle-orm/pg-core'
import { isoTimestamptz, moneyBigint, percentNumeric, qtyNumeric, sqlInList, uuidId } from '~/server/db/columns'
import { DISCOUNT_TYPE } from '~/lib/contracts'
import {
  COGS_ADJUSTMENT_SOURCE_TYPES,
  COST_BACKFILL_SOURCE_TYPES,
  COST_BASIS,
  GOODS_RECEIPT_KINDS,
  GOODS_RECEIPT_STATUSES,
  GR_ADJUSTMENT_QTY_MODES,
  GR_ADJUSTMENT_REASONS,
  GR_ALLOC_MODES,
  MOVEMENT_TYPES,
  STOCK_ADJUSTMENT_DIRECTIONS,
  STOCK_ADJUSTMENT_REASONS,
  STOCK_SOURCE_TYPES,
  STOCKTAKE_SCOPES,
  STOCKTAKE_STATUSES,
  TRANSFER_STATUSES,
} from '../domain/movement-types'
import { stdDColumns, stdLColumns, stdSColumns } from './std-columns'

/**
 * F4 inventory schema (SCHEMA §4.3.2–4.3.7). Cross-module FKs and tenant composite keys are added in custom migrations
 * (same pattern as earlier migrations); the `tenant_id` columns and RLS are also set up in custom migrations.
 */

/** Balance per (outlet, SKU): class P, read by devices through a separate snapshot. No CHECK qty ≥ 0 (DB-02). */
export const stockBalance = pgTable(
  'stock_balance',
  {
    outletId: uuidId('outlet_id').notNull(),
    skuId: uuidId('sku_id').notNull(),
    tenantId: uuidId('tenant_id').notNull(),
    qty: qtyNumeric('qty').notNull().default(sql`0`),
    inventoryValue: moneyBigint('inventory_value').notNull().default(sql`0`),
    refValue: moneyBigint('ref_value').notNull().default(sql`0`),
    refQty: qtyNumeric('ref_qty').notNull().default(sql`0`),
    rev: moneyBigint('rev').notNull().default(sql`0`),
    /** True until a price has ever been recorded for this balance (BR-HPP-014). Never goes back to true. */
    costUnknown: boolean('cost_unknown').notNull().default(true),
    /** Units used up while the cost was unknown; they get a COGS adjustment once a price arrives. */
    uncostedOutQty: qtyNumeric('uncosted_out_qty').notNull().default(sql`0`),
    /** The current cost is borrowed from another source (BR-HPP-016). */
    costEstimated: boolean('cost_estimated').notNull().default(false),
    lastMovementAt: isoTimestamptz('last_movement_at'),
    updatedAt: isoTimestamptz('updated_at').notNull().default(sql`now()`),
  },
  (t) => [
    primaryKey({ name: 'pk_stock_balance', columns: [t.outletId, t.skuId] }),
    check('ck_stock_balance__ref_qty', sql`${t.refQty} >= 0`),
    check('ck_stock_balance__uncosted_out', sql`${t.uncostedOutQty} >= 0`),
    check('ck_stock_balance__qty_scale', sql`${t.qty} = trunc(${t.qty}, 4)`),
    check('ck_stock_balance__zero_value', sql`${t.qty} <> 0 OR ${t.inventoryValue} = 0`),
    index('ix_stock_balance__negative')
      .on(t.tenantId, t.outletId)
      .where(sql`${t.qty} < 0`),
  ],
)

/** Stock card / ledger (class L, append-only; UPDATE and DELETE revoked and rejected by trigger). */
export const stockMovement = pgTable(
  'stock_movement',
  {
    ...stdLColumns(),
    skuId: uuidId('sku_id').notNull(),
    movementType: text('movement_type').notNull(),
    qtyDelta: qtyNumeric('qty_delta').notNull(),
    valueDelta: moneyBigint('value_delta').notNull(),
    qtyAfter: qtyNumeric('qty_after').notNull(),
    valueAfter: moneyBigint('value_after').notNull(),
    balSeq: moneyBigint('bal_seq').notNull(),
    costBasis: text('cost_basis').notNull(),
    isNegativeResult: boolean('is_negative_result').notNull().default(false),
    sourceType: text('source_type').notNull(),
    sourceId: uuidId('source_id').notNull(),
    reversesMovementId: uuidId('reverses_movement_id'),
    commandId: uuidId('command_id'),
    createdBy: uuidId('created_by'),
  },
  (t) => [
    unique('uq_stock_movement__source').on(t.tenantId, t.sourceType, t.sourceId, t.skuId, t.movementType),
    unique('uq_stock_movement__bal_seq').on(t.outletId, t.skuId, t.balSeq),
    index('ix_stock_movement__sku_seq').on(t.tenantId, t.outletId, t.skuId, t.balSeq),
    index('ix_stock_movement__business_date').on(t.tenantId, t.outletId, t.businessDate),
    check('ck_stock_movement__movement_type', sql`${t.movementType} IN (${sql.raw(sqlInList(MOVEMENT_TYPES))})`),
    check('ck_stock_movement__cost_basis', sql`${t.costBasis} IN (${sql.raw(sqlInList(COST_BASIS))})`),
    check('ck_stock_movement__source_type', sql`${t.sourceType} IN (${sql.raw(sqlInList(STOCK_SOURCE_TYPES))})`),
    check(
      'ck_stock_movement__qty_delta',
      sql`(${t.qtyDelta} <> 0 OR ${t.movementType} = 'VALUE_ADJUSTMENT') AND ${t.qtyDelta} = trunc(${t.qtyDelta}, 4)`,
    ),
    check(
      'ck_stock_movement__sign',
      sql`(${t.qtyDelta} > 0 AND ${t.valueDelta} >= 0) OR (${t.qtyDelta} < 0 AND ${t.valueDelta} <= 0) OR ${t.valueDelta} = 0 OR ${t.qtyDelta} = 0`,
    ),
    check('ck_stock_movement__value_adjustment_qty', sql`${t.movementType} <> 'VALUE_ADJUSTMENT' OR ${t.qtyDelta} = 0`),
    check('ck_stock_movement__zero_value_after', sql`${t.qtyAfter} <> 0 OR ${t.valueAfter} = 0`),
  ],
)

/**
 * COGS adjustment (SCHEMA §4.3.8, BR-HPP-010/013): the part of a value change that the inventory value did not
 * absorb (goods already gone, clamped, or an inbound movement corrected on a negative balance).
 * Class L, append-only, server only. Never changes `sale_line.cost_snapshot`.
 */
export const cogsAdjustment = pgTable(
  'cogs_adjustment',
  {
    ...stdLColumns(),
    skuId: uuidId('sku_id').notNull(),
    /** Positive = COGS goes up; negative = COGS goes down. */
    amount: moneyBigint('amount').notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: uuidId('source_id').notNull(),
    createdBy: uuidId('created_by'),
  },
  (t) => [
    unique('uq_cogs_adjustment__source').on(t.tenantId, t.sourceType, t.sourceId, t.skuId),
    index('ix_cogs_adjustment__sku_time').on(t.tenantId, t.outletId, t.skuId, t.processedAt),
    index('ix_cogs_adjustment__business_date').on(t.tenantId, t.outletId, t.businessDate),
    check('ck_cogs_adjustment__amount', sql`${t.amount} <> 0`),
    check(
      'ck_cogs_adjustment__source_type',
      sql`${t.sourceType} IN (${sql.raw(sqlInList(COGS_ADJUSTMENT_SOURCE_TYPES))})`,
    ),
  ],
)

/** Price lent to units that existed before it was known (class L, append-only; BR-HPP-015/017/019). */
export const costBackfill = pgTable(
  'cost_backfill',
  {
    ...stdLColumns(),
    skuId: uuidId('sku_id').notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: uuidId('source_id').notNull(),
    /** Whose price was lent; corrections collect every row with this id. */
    priceLineId: uuidId('price_line_id').notNull(),
    borrowedQtyStock: qtyNumeric('borrowed_qty_stock').notNull(),
    borrowedQtyGone: qtyNumeric('borrowed_qty_gone').notNull(),
    /** Value given to the borrowed units; a correction row holds the signed difference. */
    borrowedValue: moneyBigint('borrowed_value').notNull(),
    createdBy: uuidId('created_by'),
  },
  (t) => [
    unique('uq_cost_backfill__source').on(t.tenantId, t.sourceType, t.sourceId, t.skuId),
    index('ix_cost_backfill__price_line').on(t.tenantId, t.priceLineId),
    index('ix_cost_backfill__sku_time').on(t.tenantId, t.outletId, t.skuId, t.processedAt),
    check(
      'ck_cost_backfill__source_type',
      sql`${t.sourceType} IN (${sql.raw(sqlInList(COST_BACKFILL_SOURCE_TYPES))})`,
    ),
    check('ck_cost_backfill__qty', sql`${t.borrowedQtyStock} >= 0 AND ${t.borrowedQtyGone} >= 0`),
  ],
)

/** Simple reference supplier (class S, server-only). */
export const supplier = pgTable(
  'supplier',
  {
    ...stdSColumns(),
    name: text('name').notNull(),
    contact: text('contact'),
    /** System supplier "Umum" (BR-STK-021): one per tenant, renamable, never deleted. */
    isSystem: boolean('is_system').notNull().default(false),
    /** Supplier is a PKP (VAT-registered) seller (BR-STK-048); the system supplier is never PKP. */
    isPkp: boolean('is_pkp').notNull().default(false),
  },
  (t) => [
    uniqueIndex('uq_supplier__tenant_name')
      .on(t.tenantId, sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} IS NULL`),
    uniqueIndex('uq_supplier__tenant_system').on(t.tenantId).where(sql`${t.isSystem}`),
    check('ck_supplier__name_len', sql`char_length(${t.name}) BETWEEN 1 AND 120`),
    check('ck_supplier__contact_len', sql`${t.contact} IS NULL OR char_length(${t.contact}) <= 200`),
    check('ck_supplier__system_not_deleted', sql`NOT ${t.isSystem} OR ${t.deletedAt} IS NULL`),
    check('ck_supplier__system_not_pkp', sql`NOT ${t.isSystem} OR NOT ${t.isPkp}`),
  ],
)

/** Goods receipt (class D) with the full value chain (SCHEMA §4.3.5, BR-STK-034..037). No reversal document. */
export const goodsReceipt = pgTable(
  'goods_receipt',
  {
    ...stdDColumns(),
    /** Snapshot of the outlet time zone when the document was created (BR-TIM-007). */
    outletTimezone: text('outlet_timezone').notNull(),
    supplierId: uuidId('supplier_id').notNull(),
    /** `OPENING` = opening balance (BR-STK-052): excluded from purchase reports. */
    kind: text('kind').notNull().default('PURCHASE'),
    supplierRef: text('supplier_ref'),
    noInvoiceReason: text('no_invoice_reason'),
    supplierInvoiceDate: date('supplier_invoice_date', { mode: 'string' }),
    isPkp: boolean('is_pkp'),
    /** Snapshot of the supplier PKP status at posting (BR-STK-048). */
    supplierIsPkp: boolean('supplier_is_pkp'),
    /** Typed prices include PPN; stored results stay before PPN (BR-STK-050). */
    pricesIncludePpn: boolean('prices_include_ppn').notNull().default(false),
    grossTotal: moneyBigint('gross_total').notNull().default(sql`0`),
    lineDiscountTotal: moneyBigint('line_discount_total').notNull().default(sql`0`),
    docDiscountType: text('doc_discount_type'),
    docDiscountPct: percentNumeric('doc_discount_pct'),
    docDiscountInput: moneyBigint('doc_discount_input'),
    docDiscountAmount: moneyBigint('doc_discount_amount').notNull().default(sql`0`),
    chargesTotal: moneyBigint('charges_total').notNull().default(sql`0`),
    ppnAmount: moneyBigint('ppn_amount').notNull().default(sql`0`),
    invoiceTotal: moneyBigint('invoice_total').notNull().default(sql`0`),
    allocMode: text('alloc_mode').notNull().default('AUTO'),
    totalValue: moneyBigint('total_value').notNull().default(sql`0`),
  },
  (t) => [
    unique('uq_goods_receipt__doc_no').on(t.tenantId, t.docNo),
    check('ck_goods_receipt__status', sql`${t.status} IN (${sql.raw(sqlInList(GOODS_RECEIPT_STATUSES))})`),
    check('ck_goods_receipt__kind', sql`${t.kind} IN (${sql.raw(sqlInList(GOODS_RECEIPT_KINDS))})`),
    check('ck_goods_receipt__cancel_reason', sql`${t.cancelReason} IS NULL OR char_length(${t.cancelReason}) BETWEEN 1 AND 200`),
    check(
      'ck_goods_receipt__canceled',
      sql`${t.status} <> 'CANCELED' OR (${t.cancelReason} IS NOT NULL AND ${t.canceledAt} IS NOT NULL AND ${t.canceledBy} IS NOT NULL)`,
    ),
    check('ck_goods_receipt__total_value', sql`${t.totalValue} >= 0`),
    check('ck_goods_receipt__supplier_ref_len', sql`${t.supplierRef} IS NULL OR char_length(${t.supplierRef}) <= 60`),
    check(
      'ck_goods_receipt__no_invoice_reason_len',
      sql`${t.noInvoiceReason} IS NULL OR char_length(${t.noInvoiceReason}) BETWEEN 1 AND 200`,
    ),
    check(
      'ck_goods_receipt__invoice_ref',
      sql`${t.status} <> 'POSTED' OR ((${t.supplierRef} IS NULL) <> (${t.noInvoiceReason} IS NULL))`,
    ),
    check('ck_goods_receipt__pkp_posted', sql`${t.status} <> 'POSTED' OR ${t.isPkp} IS NOT NULL`),
    check('ck_goods_receipt__supplier_pkp_posted', sql`${t.status} <> 'POSTED' OR ${t.supplierIsPkp} IS NOT NULL`),
    check(
      'ck_goods_receipt__supplier_pkp_ppn',
      sql`${t.supplierIsPkp} IS NULL OR ${t.supplierIsPkp} OR (${t.ppnAmount} = 0 AND NOT ${t.pricesIncludePpn})`,
    ),
    check(
      'ck_goods_receipt__doc_discount_type',
      sql.raw(`doc_discount_type IS NULL OR doc_discount_type IN (${sqlInList(DISCOUNT_TYPE)})`),
    ),
    check(
      'ck_goods_receipt__doc_discount_pct',
      sql`${t.docDiscountPct} IS NULL OR (${t.docDiscountPct} >= 0 AND ${t.docDiscountPct} <= 100)`,
    ),
    check('ck_goods_receipt__doc_discount_input', sql`${t.docDiscountInput} IS NULL OR ${t.docDiscountInput} >= 0`),
    check(
      'ck_goods_receipt__doc_discount_pair',
      sql`(${t.docDiscountType} IS NULL) = (${t.docDiscountPct} IS NULL AND ${t.docDiscountInput} IS NULL)`,
    ),
    check(
      'ck_goods_receipt__amounts',
      sql`${t.grossTotal} >= 0 AND ${t.lineDiscountTotal} >= 0 AND ${t.docDiscountAmount} >= 0 AND ${t.chargesTotal} >= 0 AND ${t.ppnAmount} >= 0 AND ${t.invoiceTotal} >= 0`,
    ),
    check('ck_goods_receipt__alloc_mode', sql.raw(`alloc_mode IN (${sqlInList(GR_ALLOC_MODES)})`)),
    check(
      'ck_goods_receipt__outlet_timezone',
      sql`${t.outletTimezone} IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')`,
    ),
  ],
)

export const goodsReceiptLine = pgTable(
  'goods_receipt_line',
  {
    id: uuidId('id').primaryKey(),
    tenantId: uuidId('tenant_id').notNull(),
    goodsReceiptId: uuidId('goods_receipt_id').notNull(),
    lineNo: integer('line_no').notNull(),
    skuId: uuidId('sku_id').notNull(),
    uomId: uuidId('uom_id').notNull(),
    qty: qtyNumeric('qty').notNull(),
    qtyBonus: qtyNumeric('qty_bonus').notNull().default(sql`0`),
    conversionFactor: qtyNumeric('conversion_factor').notNull(),
    qtyBase: qtyNumeric('qty_base').notNull(),
    qtyBonusBase: qtyNumeric('qty_bonus_base').notNull().default(sql`0`),
    unitCost: moneyBigint('unit_cost'),
    /** Typed gross value (NULL when a unit cost was typed); includes PPN when the header says so. */
    lineValueInput: moneyBigint('line_value_input'),
    lineValue: moneyBigint('line_value').notNull(),
    discountType: text('discount_type'),
    discountPct: percentNumeric('discount_pct'),
    discountInput: moneyBigint('discount_input'),
    lineDiscount: moneyBigint('line_discount').notNull().default(sql`0`),
    lineNet: moneyBigint('line_net').notNull().default(sql`0`),
    docDiscountAlloc: moneyBigint('doc_discount_alloc').notNull().default(sql`0`),
    /** Typed manual document-discount allocation (NULL in AUTO mode); includes PPN when the header says so. */
    docDiscountAllocInput: moneyBigint('doc_discount_alloc_input'),
    chargeAlloc: moneyBigint('charge_alloc').notNull().default(sql`0`),
    taxable: boolean('taxable').notNull().default(true),
    ppnAlloc: moneyBigint('ppn_alloc').notNull().default(sql`0`),
    costValue: moneyBigint('cost_value').notNull().default(sql`0`),
  },
  (t) => [
    unique('uq_goods_receipt_line__line_no').on(t.goodsReceiptId, t.lineNo),
    check('ck_goods_receipt_line__qty', sql`${t.qty} >= 0`),
    check('ck_goods_receipt_line__qty_bonus', sql`${t.qtyBonus} >= 0`),
    check('ck_goods_receipt_line__qty_total', sql`${t.qty} + ${t.qtyBonus} > 0`),
    check('ck_goods_receipt_line__factor', sql`${t.conversionFactor} > 0`),
    check('ck_goods_receipt_line__qty_base', sql`${t.qtyBase} >= 0`),
    check('ck_goods_receipt_line__qty_bonus_base', sql`${t.qtyBonusBase} >= 0`),
    check('ck_goods_receipt_line__unit_cost', sql`${t.unitCost} IS NULL OR ${t.unitCost} >= 0`),
    check('ck_goods_receipt_line__line_value', sql`${t.lineValue} >= 0`),
    check('ck_goods_receipt_line__line_value_input', sql`${t.lineValueInput} IS NULL OR ${t.lineValueInput} >= 0`),
    check(
      'ck_goods_receipt_line__doc_discount_alloc_input',
      sql`${t.docDiscountAllocInput} IS NULL OR ${t.docDiscountAllocInput} >= 0`,
    ),
    check(
      'ck_goods_receipt_line__discount_type',
      sql.raw(`discount_type IS NULL OR discount_type IN (${sqlInList(DISCOUNT_TYPE)})`),
    ),
    check(
      'ck_goods_receipt_line__discount_pct',
      sql`${t.discountPct} IS NULL OR (${t.discountPct} >= 0 AND ${t.discountPct} <= 100)`,
    ),
    check('ck_goods_receipt_line__discount_input', sql`${t.discountInput} IS NULL OR ${t.discountInput} >= 0`),
    check(
      'ck_goods_receipt_line__discount_pair',
      sql`(${t.discountType} IS NULL) = (${t.discountPct} IS NULL AND ${t.discountInput} IS NULL)`,
    ),
    check('ck_goods_receipt_line__line_discount', sql`${t.lineDiscount} >= 0`),
    check(
      'ck_goods_receipt_line__line_net',
      sql`${t.lineNet} = ${t.lineValue} - ${t.lineDiscount} AND ${t.lineNet} >= 0`,
    ),
    check(
      'ck_goods_receipt_line__doc_discount_alloc',
      sql`${t.docDiscountAlloc} >= 0 AND ${t.docDiscountAlloc} <= ${t.lineNet}`,
    ),
    check('ck_goods_receipt_line__charge_alloc', sql`${t.chargeAlloc} >= 0`),
    check('ck_goods_receipt_line__ppn_alloc', sql`${t.ppnAlloc} >= 0`),
    check('ck_goods_receipt_line__cost_value', sql`${t.costValue} >= 0`),
  ],
)

/** Labelled additional charges of a goods receipt (SCHEMA §4.3.5, BR-STK-034). */
export const goodsReceiptCharge = pgTable(
  'goods_receipt_charge',
  {
    id: uuidId('id').primaryKey(),
    tenantId: uuidId('tenant_id').notNull(),
    goodsReceiptId: uuidId('goods_receipt_id').notNull(),
    lineNo: integer('line_no').notNull(),
    label: text('label').notNull(),
    amount: moneyBigint('amount').notNull(),
  },
  (t) => [
    unique('uq_goods_receipt_charge__line_no').on(t.goodsReceiptId, t.lineNo),
    check('ck_goods_receipt_charge__line_no', sql`${t.lineNo} > 0`),
    check('ck_goods_receipt_charge__label_len', sql`char_length(${t.label}) BETWEEN 1 AND 60`),
    check('ck_goods_receipt_charge__amount', sql`${t.amount} >= 0`),
  ],
)

/** GR adjustment document `GRA` (class D, SCHEMA §4.3.9, BR-STK-039/040). References exactly one POSTED goods receipt. */
export const grAdjustment = pgTable(
  'gr_adjustment',
  {
    ...stdDColumns(),
    /** Snapshot of the outlet time zone when the document was created (BR-TIM-007). */
    outletTimezone: text('outlet_timezone').notNull(),
    goodsReceiptId: uuidId('goods_receipt_id').notNull(),
    reason: text('reason').notNull(),
    /** Copied from the source goods receipt (BR-STK-036). */
    isPkp: boolean('is_pkp').notNull(),
    totalCostDelta: moneyBigint('total_cost_delta').notNull().default(sql`0`),
    totalPpnDelta: moneyBigint('total_ppn_delta').notNull().default(sql`0`),
  },
  (t) => [
    unique('uq_gr_adjustment__doc_no').on(t.tenantId, t.docNo),
    index('ix_gr_adjustment__receipt').on(t.tenantId, t.goodsReceiptId),
    index('ix_gr_adjustment__outlet_date').on(t.tenantId, t.outletId, t.businessDate),
    check('ck_gr_adjustment__status', sql`${t.status} IN (${sql.raw(sqlInList(GOODS_RECEIPT_STATUSES))})`),
    check('ck_gr_adjustment__cancel_reason', sql`${t.cancelReason} IS NULL OR char_length(${t.cancelReason}) BETWEEN 1 AND 200`),
    check(
      'ck_gr_adjustment__canceled',
      sql`${t.status} <> 'CANCELED' OR (${t.cancelReason} IS NOT NULL AND ${t.canceledAt} IS NOT NULL AND ${t.canceledBy} IS NOT NULL)`,
    ),
    check('ck_gr_adjustment__reason', sql`${t.reason} IN (${sql.raw(sqlInList(GR_ADJUSTMENT_REASONS))})`),
    check(
      'ck_gr_adjustment__outlet_timezone',
      sql`${t.outletTimezone} IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')`,
    ),
  ],
)

export const grAdjustmentLine = pgTable(
  'gr_adjustment_line',
  {
    id: uuidId('id').primaryKey(),
    tenantId: uuidId('tenant_id').notNull(),
    grAdjustmentId: uuidId('gr_adjustment_id').notNull(),
    lineNo: integer('line_no').notNull(),
    grLineId: uuidId('gr_line_id').notNull(),
    skuId: uuidId('sku_id').notNull(),
    uomId: uuidId('uom_id').notNull(),
    conversionFactor: qtyNumeric('conversion_factor').notNull(),
    qtyDelta: qtyNumeric('qty_delta').notNull().default(sql`0`),
    qtyBonusDelta: qtyNumeric('qty_bonus_delta').notNull().default(sql`0`),
    qtyDeltaBase: qtyNumeric('qty_delta_base').notNull().default(sql`0`),
    qtyMode: text('qty_mode'),
    valueDelta: moneyBigint('value_delta').notNull().default(sql`0`),
    ppnDelta: moneyBigint('ppn_delta').notNull().default(sql`0`),
    qtyValue: moneyBigint('qty_value'),
    costDelta: moneyBigint('cost_delta'),
    stockValueDelta: moneyBigint('stock_value_delta'),
    cogsDelta: moneyBigint('cogs_delta'),
  },
  (t) => [
    unique('uq_gr_adjustment_line__line_no').on(t.grAdjustmentId, t.lineNo),
    unique('uq_gr_adjustment_line__gr_line').on(t.grAdjustmentId, t.grLineId),
    index('ix_gr_adjustment_line__gr_line').on(t.tenantId, t.grLineId),
    check('ck_gr_adjustment_line__line_no', sql`${t.lineNo} > 0`),
    check('ck_gr_adjustment_line__factor', sql`${t.conversionFactor} > 0`),
    check(
      'ck_gr_adjustment_line__qty_mode',
      sql`${t.qtyMode} IS NULL OR ${t.qtyMode} IN (${sql.raw(sqlInList(GR_ADJUSTMENT_QTY_MODES))})`,
    ),
    check('ck_gr_adjustment_line__qty_mode_required', sql`${t.qtyDelta} = 0 OR ${t.qtyMode} IS NOT NULL`),
    check(
      'ck_gr_adjustment_line__not_empty',
      sql`${t.qtyDelta} <> 0 OR ${t.qtyBonusDelta} <> 0 OR ${t.valueDelta} <> 0 OR ${t.ppnDelta} <> 0`,
    ),
    check(
      'ck_gr_adjustment_line__cost_split',
      sql`${t.costDelta} IS NULL OR ${t.costDelta} = ${t.stockValueDelta} + ${t.cogsDelta}`,
    ),
  ],
)

/** Purchase return `GRR` (class D, SCHEMA §4.3.10, BR-STK-041): partial return of one POSTED goods receipt. */
export const purchaseReturn = pgTable(
  'purchase_return',
  {
    ...stdDColumns(),
    /** Snapshot of the outlet time zone when the document was created (BR-TIM-007). */
    outletTimezone: text('outlet_timezone').notNull(),
    goodsReceiptId: uuidId('goods_receipt_id').notNull(),
    supplierId: uuidId('supplier_id').notNull(),
    isPkp: boolean('is_pkp').notNull(),
    ppnAmount: moneyBigint('ppn_amount').notNull().default(sql`0`),
    totalValue: moneyBigint('total_value').notNull().default(sql`0`),
  },
  (t) => [
    unique('uq_purchase_return__doc_no').on(t.tenantId, t.docNo),
    index('ix_purchase_return__receipt').on(t.tenantId, t.goodsReceiptId),
    index('ix_purchase_return__outlet_date').on(t.tenantId, t.outletId, t.businessDate),
    check('ck_purchase_return__status', sql`${t.status} IN (${sql.raw(sqlInList(GOODS_RECEIPT_STATUSES))})`),
    check('ck_purchase_return__cancel_reason', sql`${t.cancelReason} IS NULL OR char_length(${t.cancelReason}) BETWEEN 1 AND 200`),
    check(
      'ck_purchase_return__canceled',
      sql`${t.status} <> 'CANCELED' OR (${t.cancelReason} IS NOT NULL AND ${t.canceledAt} IS NOT NULL AND ${t.canceledBy} IS NOT NULL)`,
    ),
    check('ck_purchase_return__ppn_amount', sql`${t.ppnAmount} >= 0`),
    check('ck_purchase_return__ppn_pkp', sql`${t.isPkp} OR ${t.ppnAmount} = 0`),
    check('ck_purchase_return__total_value', sql`${t.totalValue} >= 0`),
    check(
      'ck_purchase_return__outlet_timezone',
      sql`${t.outletTimezone} IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')`,
    ),
  ],
)

export const purchaseReturnLine = pgTable(
  'purchase_return_line',
  {
    id: uuidId('id').primaryKey(),
    tenantId: uuidId('tenant_id').notNull(),
    purchaseReturnId: uuidId('purchase_return_id').notNull(),
    lineNo: integer('line_no').notNull(),
    grLineId: uuidId('gr_line_id').notNull(),
    skuId: uuidId('sku_id').notNull(),
    uomId: uuidId('uom_id').notNull(),
    conversionFactor: qtyNumeric('conversion_factor').notNull(),
    qty: qtyNumeric('qty').notNull(),
    qtyBase: qtyNumeric('qty_base').notNull(),
    ppnAlloc: moneyBigint('ppn_alloc').notNull().default(sql`0`),
    costValue: moneyBigint('cost_value'),
    stockValueDelta: moneyBigint('stock_value_delta'),
    cogsDelta: moneyBigint('cogs_delta'),
  },
  (t) => [
    unique('uq_purchase_return_line__line_no').on(t.purchaseReturnId, t.lineNo),
    unique('uq_purchase_return_line__gr_line').on(t.purchaseReturnId, t.grLineId),
    index('ix_purchase_return_line__gr_line').on(t.tenantId, t.grLineId),
    check('ck_purchase_return_line__line_no', sql`${t.lineNo} > 0`),
    check('ck_purchase_return_line__factor', sql`${t.conversionFactor} > 0`),
    check('ck_purchase_return_line__qty', sql`${t.qty} > 0`),
    check('ck_purchase_return_line__qty_base', sql`${t.qtyBase} > 0`),
    check('ck_purchase_return_line__ppn_alloc', sql`${t.ppnAlloc} >= 0`),
    check('ck_purchase_return_line__cost_value', sql`${t.costValue} IS NULL OR ${t.costValue} >= 0`),
    check('ck_purchase_return_line__stock_value_delta', sql`${t.stockValueDelta} IS NULL OR ${t.stockValueDelta} <= 0`),
    check(
      'ck_purchase_return_line__cost_split',
      sql`${t.costValue} IS NULL OR -${t.costValue} = ${t.stockValueDelta} + ${t.cogsDelta}`,
    ),
  ],
)

/** Stock adjustment `ADJ` (class D, SCHEMA §4.3.11, BR-STK-042): non-stocktake stock change with a reason. */
export const stockAdjustment = pgTable(
  'stock_adjustment',
  {
    ...stdDColumns(),
    /** Snapshot of the outlet time zone when the document was created (BR-TIM-007). */
    outletTimezone: text('outlet_timezone').notNull(),
    reason: text('reason').notNull(),
    totalValueDelta: moneyBigint('total_value_delta'),
    productionOrderId: uuidId('production_order_id'),
  },
  (t) => [
    unique('uq_stock_adjustment__doc_no').on(t.tenantId, t.docNo),
    index('ix_stock_adjustment__outlet_date').on(t.tenantId, t.outletId, t.businessDate),
    check('ck_stock_adjustment__status', sql`${t.status} IN (${sql.raw(sqlInList(GOODS_RECEIPT_STATUSES))})`),
    check('ck_stock_adjustment__cancel_reason', sql`${t.cancelReason} IS NULL OR char_length(${t.cancelReason}) BETWEEN 1 AND 200`),
    check(
      'ck_stock_adjustment__canceled',
      sql`${t.status} <> 'CANCELED' OR (${t.cancelReason} IS NOT NULL AND ${t.canceledAt} IS NOT NULL AND ${t.canceledBy} IS NOT NULL)`,
    ),
    check('ck_stock_adjustment__reason', sql`${t.reason} IN (${sql.raw(sqlInList(STOCK_ADJUSTMENT_REASONS))})`),
    check(
      'ck_stock_adjustment__production_link',
      sql`(${t.reason} = 'KOREKSI_PRODUKSI') = (${t.productionOrderId} IS NOT NULL)`,
    ),
    check(
      'ck_stock_adjustment__outlet_timezone',
      sql`${t.outletTimezone} IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')`,
    ),
  ],
)

export const stockAdjustmentLine = pgTable(
  'stock_adjustment_line',
  {
    id: uuidId('id').primaryKey(),
    tenantId: uuidId('tenant_id').notNull(),
    stockAdjustmentId: uuidId('stock_adjustment_id').notNull(),
    lineNo: integer('line_no').notNull(),
    skuId: uuidId('sku_id').notNull(),
    uomId: uuidId('uom_id').notNull(),
    conversionFactor: qtyNumeric('conversion_factor').notNull(),
    direction: text('direction').notNull(),
    qty: qtyNumeric('qty').notNull(),
    qtyBase: qtyNumeric('qty_base').notNull(),
    fromMenuSkuId: uuidId('from_menu_sku_id'),
    fromMenuPortions: qtyNumeric('from_menu_portions'),
    valueDelta: moneyBigint('value_delta'),
  },
  (t) => [
    unique('uq_stock_adjustment_line__line_no').on(t.stockAdjustmentId, t.lineNo),
    check('ck_stock_adjustment_line__line_no', sql`${t.lineNo} > 0`),
    check('ck_stock_adjustment_line__factor', sql`${t.conversionFactor} > 0`),
    check('ck_stock_adjustment_line__direction', sql`${t.direction} IN (${sql.raw(sqlInList(STOCK_ADJUSTMENT_DIRECTIONS))})`),
    check('ck_stock_adjustment_line__qty', sql`${t.qty} > 0`),
    check('ck_stock_adjustment_line__qty_base', sql`${t.qtyBase} > 0`),
    check('ck_stock_adjustment_line__portions', sql`${t.fromMenuPortions} IS NULL OR ${t.fromMenuPortions} > 0`),
    check('ck_stock_adjustment_line__menu_pair', sql`(${t.fromMenuSkuId} IS NULL) = (${t.fromMenuPortions} IS NULL)`),
    check('ck_stock_adjustment_line__menu_out', sql`${t.fromMenuSkuId} IS NULL OR ${t.direction} = 'OUT'`),
    check(
      'ck_stock_adjustment_line__value_sign',
      sql`${t.valueDelta} IS NULL OR (${t.direction} = 'OUT' AND ${t.valueDelta} <= 0) OR (${t.direction} = 'IN' AND ${t.valueDelta} >= 0)`,
    ),
  ],
)

/** Server-only production recipe (BOM) of one finished/semi-finished SKU (class S, SCHEMA §4.3.x). */
export const productionBom = pgTable(
  'production_bom',
  {
    ...stdSColumns(),
    outputSkuId: uuidId('output_sku_id').notNull(),
    stdYieldQty: qtyNumeric('std_yield_qty').notNull(),
    note: text('note'),
  },
  (t) => [
    unique('uq_production_bom__tenant_id_id').on(t.tenantId, t.id),
    uniqueIndex('uq_production_bom__output_sku')
      .on(t.tenantId, t.outputSkuId)
      .where(sql`${t.deletedAt} IS NULL`),
    check('ck_production_bom__yield', sql`${t.stdYieldQty} > 0`),
    check('ck_production_bom__note_len', sql`${t.note} IS NULL OR char_length(${t.note}) <= 200`),
  ],
)

export const productionBomItem = pgTable(
  'production_bom_item',
  {
    ...stdSColumns(),
    bomId: uuidId('bom_id').notNull(),
    ingredientSkuId: uuidId('ingredient_sku_id').notNull(),
    qty: qtyNumeric('qty').notNull(),
  },
  (t) => [
    unique('uq_production_bom_item__tenant_id_id').on(t.tenantId, t.id),
    unique('uq_production_bom_item__bom_ingredient').on(t.bomId, t.ingredientSkuId),
    check('ck_production_bom_item__qty', sql`${t.qty} > 0`),
  ],
)

/** Production document (class D): turns ingredient stock into stock of one output SKU (BR-STK-054). */
export const productionOrder = pgTable(
  'production_order',
  {
    ...stdDColumns(),
    /** Snapshot of the outlet time zone when the document was created (BR-TIM-007). */
    outletTimezone: text('outlet_timezone').notNull(),
    bomId: uuidId('bom_id'),
    outputSkuId: uuidId('output_sku_id').notNull(),
    stdYieldQty: qtyNumeric('std_yield_qty'),
    outputQty: qtyNumeric('output_qty').notNull(),
    totalInputValue: moneyBigint('total_input_value'),
  },
  (t) => [
    unique('uq_production_order__doc_no').on(t.tenantId, t.docNo),
    unique('uq_production_order__tenant_id_id').on(t.tenantId, t.id),
    index('ix_production_order__outlet_date').on(t.tenantId, t.outletId, t.businessDate),
    check('ck_production_order__status', sql`${t.status} IN (${sql.raw(sqlInList(GOODS_RECEIPT_STATUSES))})`),
    check('ck_production_order__cancel_reason', sql`${t.cancelReason} IS NULL OR char_length(${t.cancelReason}) BETWEEN 1 AND 200`),
    check(
      'ck_production_order__canceled',
      sql`${t.status} <> 'CANCELED' OR (${t.cancelReason} IS NOT NULL AND ${t.canceledAt} IS NOT NULL AND ${t.canceledBy} IS NOT NULL)`,
    ),
    check('ck_production_order__output_qty', sql`${t.outputQty} > 0`),
    check('ck_production_order__std_yield', sql`${t.stdYieldQty} IS NULL OR ${t.stdYieldQty} > 0`),
    check(
      'ck_production_order__outlet_timezone',
      sql`${t.outletTimezone} IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')`,
    ),
  ],
)

export const productionOrderLine = pgTable(
  'production_order_line',
  {
    id: uuidId('id').primaryKey(),
    tenantId: uuidId('tenant_id').notNull(),
    productionOrderId: uuidId('production_order_id').notNull(),
    lineNo: integer('line_no').notNull(),
    skuId: uuidId('sku_id').notNull(),
    stdQty: qtyNumeric('std_qty'),
    qty: qtyNumeric('qty').notNull(),
    valueDelta: moneyBigint('value_delta'),
  },
  (t) => [
    unique('uq_production_order_line__tenant_id_id').on(t.tenantId, t.id),
    unique('uq_production_order_line__line_no').on(t.productionOrderId, t.lineNo),
    unique('uq_production_order_line__sku').on(t.productionOrderId, t.skuId),
    check('ck_production_order_line__line_no', sql`${t.lineNo} > 0`),
    check('ck_production_order_line__qty', sql`${t.qty} > 0`),
    check('ck_production_order_line__std_qty', sql`${t.stdQty} IS NULL OR ${t.stdQty} > 0`),
    check('ck_production_order_line__value_sign', sql`${t.valueDelta} IS NULL OR ${t.valueDelta} <= 0`),
  ],
)

/** Two-step inter-outlet transfer (class D). `outlet_id` = source outlet (STD-D). */
export const transfer = pgTable(
  'transfer',
  {
    ...stdDColumns(),
    /** Snapshot of the outlet time zone when the document was created (BR-TIM-007). */
    outletTimezone: text('outlet_timezone').notNull(),
    toOutletId: uuidId('to_outlet_id').notNull(),
    sentAt: isoTimestamptz('sent_at'),
    sentBy: uuidId('sent_by'),
    receivedAt: isoTimestamptz('received_at'),
    receivedBy: uuidId('received_by'),
    closeReasonCode: text('close_reason_code'),
    closeReasonText: text('close_reason_text'),
  },
  (t) => [
    unique('uq_transfer__doc_no').on(t.tenantId, t.docNo),
    check('ck_transfer__outlets', sql`${t.toOutletId} <> ${t.outletId}`),
    check('ck_transfer__status', sql`${t.status} IN (${sql.raw(sqlInList(TRANSFER_STATUSES))})`),
    check('ck_transfer__cancel_reason', sql`${t.cancelReason} IS NULL OR char_length(${t.cancelReason}) BETWEEN 1 AND 200`),
    check(
      'ck_transfer__canceled',
      sql`${t.status} <> 'CANCELED' OR (${t.cancelReason} IS NOT NULL AND ${t.canceledAt} IS NOT NULL AND ${t.canceledBy} IS NOT NULL)`,
    ),
    check('ck_transfer__sent', sql`${t.status} <> 'SENT' OR (${t.sentAt} IS NOT NULL AND ${t.sentBy} IS NOT NULL)`),
    check('ck_transfer__received', sql`${t.status} <> 'RECEIVED' OR ${t.receivedAt} IS NOT NULL`),
    index('ix_transfer__in_transit')
      .on(t.tenantId, t.toOutletId)
      .where(sql`${t.status} = 'SENT'`),
    check(
      'ck_transfer__outlet_timezone',
      sql`${t.outletTimezone} IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')`,
    ),
  ],
)

export const transferLine = pgTable(
  'transfer_line',
  {
    id: uuidId('id').primaryKey(),
    tenantId: uuidId('tenant_id').notNull(),
    transferId: uuidId('transfer_id').notNull(),
    lineNo: integer('line_no').notNull(),
    skuId: uuidId('sku_id').notNull(),
    uomId: uuidId('uom_id').notNull(),
    qtyInput: qtyNumeric('qty_input').notNull(),
    conversionFactor: qtyNumeric('conversion_factor').notNull(),
    qtySentBase: qtyNumeric('qty_sent_base').notNull(),
    valueSent: moneyBigint('value_sent'),
    qtyReceivedBase: qtyNumeric('qty_received_base'),
    valueReceived: moneyBigint('value_received'),
    qtyVarianceBase: qtyNumeric('qty_variance_base'),
    valueVariance: moneyBigint('value_variance'),
  },
  (t) => [
    unique('uq_transfer_line__line_no').on(t.transferId, t.lineNo),
    check('ck_transfer_line__qty_input', sql`${t.qtyInput} > 0`),
    check('ck_transfer_line__factor', sql`${t.conversionFactor} > 0`),
    check('ck_transfer_line__qty_sent', sql`${t.qtySentBase} > 0`),
    check(
      'ck_transfer_line__qty_received',
      sql`${t.qtyReceivedBase} IS NULL OR (${t.qtyReceivedBase} BETWEEN 0 AND ${t.qtySentBase})`,
    ),
  ],
)

/** Stocktake document (class D). The balance snapshot is taken when the document is created (BR-STK-030/031). */
export const stocktake = pgTable(
  'stocktake',
  {
    ...stdDColumns(),
    /** Snapshot of the outlet time zone when the document was created (BR-TIM-007). */
    outletTimezone: text('outlet_timezone').notNull(),
    scope: text('scope').notNull().default('SELECTED'),
    snapshotAt: isoTimestamptz('snapshot_at').notNull(),
  },
  (t) => [
    unique('uq_stocktake__doc_no').on(t.tenantId, t.docNo),
    check('ck_stocktake__status', sql`${t.status} IN (${sql.raw(sqlInList(STOCKTAKE_STATUSES))})`),
    check('ck_stocktake__cancel_reason', sql`${t.cancelReason} IS NULL OR char_length(${t.cancelReason}) BETWEEN 1 AND 200`),
    check(
      'ck_stocktake__canceled',
      sql`${t.status} <> 'CANCELED' OR (${t.cancelReason} IS NOT NULL AND ${t.canceledAt} IS NOT NULL AND ${t.canceledBy} IS NOT NULL)`,
    ),
    check('ck_stocktake__scope', sql`${t.scope} IN (${sql.raw(sqlInList(STOCKTAKE_SCOPES))})`),
    check(
      'ck_stocktake__outlet_timezone',
      sql`${t.outletTimezone} IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')`,
    ),
  ],
)

export const stocktakeLine = pgTable(
  'stocktake_line',
  {
    id: uuidId('id').primaryKey(),
    tenantId: uuidId('tenant_id').notNull(),
    stocktakeId: uuidId('stocktake_id').notNull(),
    skuId: uuidId('sku_id').notNull(),
    snapshotQty: qtyNumeric('snapshot_qty').notNull(),
    countedQty: qtyNumeric('counted_qty'),
    deltaQty: qtyNumeric('delta_qty').generatedAlwaysAs(sql`counted_qty - snapshot_qty`),
    deltaValue: moneyBigint('delta_value'),
  },
  (t) => [
    unique('uq_stocktake_line__sku').on(t.stocktakeId, t.skuId),
    check('ck_stocktake_line__counted', sql`${t.countedQty} IS NULL OR ${t.countedQty} >= 0`),
  ],
)

/** Table binder used by custom migrations (exported so schema tests can check the table list). */
export const INVENTORY_TABLE_NAMES = [
  'stock_balance',
  'stock_movement',
  'cogs_adjustment',
  'cost_backfill',
  'supplier',
  'goods_receipt',
  'goods_receipt_line',
  'goods_receipt_charge',
  'gr_adjustment',
  'gr_adjustment_line',
  'purchase_return',
  'purchase_return_line',
  'stock_adjustment',
  'stock_adjustment_line',
  'transfer',
  'transfer_line',
  'stocktake',
  'stocktake_line',
  'production_bom',
  'production_bom_item',
  'production_order',
  'production_order_line',
] as const

