import {
  COMMAND_PAYLOAD_SCHEMAS,
  SCHEMA_VERSION,
  type FinalizeSalePayloadV2,
} from '~/lib/contracts'
import { toMoney, ZERO, type Money, type OutletTimezone } from '~/lib/kernel'
import {
  calcAndSettle,
  settlePayments,
  verifySale,
  type PaymentInput,
  type VerifyResult,
} from '~/lib/sales-calc'
import type { SaleLineRecord, SalePaymentRecord, SaleRecord } from '../db/types'
import { toCalcInput, type CartLine, type CartState } from './cart'

/** Line snapshot (BR-CAT-044): both values or both null so the server resolves a legacy line. */
function typeSnapshotOf(line: CartLine): { product_type: 'RETAIL' | 'MENU_FNB' | null; track_stock: boolean | null } {
  if (line.productType && typeof line.trackStock === 'boolean') {
    return { product_type: line.productType, track_stock: line.trackStock }
  }
  return { product_type: null, track_stock: null }
}

export interface DetailedPaymentEntry {
  methodId: string
  methodCode: string
  methodName: string
  kind: 'CASH' | 'NON_CASH'
  amount: Money
  reference?: string | null
}

export interface BuildFinalizeSaleInput {
  cart: CartState
  payments: readonly DetailedPaymentEntry[]
  saleId: string
  lineIds: readonly string[]
  paymentIds: readonly string[]
  invoice: {
    invoiceNo: string
    prefix: string
    period: string
    seq: number
  }
  deviceMeta: {
    tenantId: string
    outletId: string
    registerId: string
    deviceId: string
    shiftId: string
    staffId: string
    createdAtDevice: string
    occurredAt: string
    businessDate: string
    clockOffsetMs: number
    catalogCursor: number | null
  }
  outletMeta: {
    legalEntityId: string
    legalEntityNpwp: string | null
    legalEntityIsPkp: boolean
    receiptLocale: 'id-ID' | 'en-US'
    timezone: OutletTimezone
  }
  billDiscountApprovedBy?: string | null
}

export interface BuiltFinalizeSale {
  payload: FinalizeSalePayloadV2
  verifyResult: VerifyResult
  saleRecord: SaleRecord
  lineRecords: SaleLineRecord[]
  paymentRecords: SalePaymentRecord[]
}

type FinalizeLine = FinalizeSalePayloadV2['lines'][number]

/** Calc + settlement computed once; an equal-share cart reuses its stored calc (no per-line calc). */
function computeCalcAndSettlement(cart: CartState, rawPayments: readonly PaymentInput[]) {
  if (cart.equalShare) {
    return {
      calc: { ...cart.equalShare.calc, lines: [] as const },
      settlement: settlePayments({
        grandTotal: cart.equalShare.calc.grandTotal,
        cashRoundingUnit: cart.cashRoundingUnit,
        payments: rawPayments,
      }),
    }
  }
  return calcAndSettle(toCalcInput(cart), rawPayments, cart.cashRoundingUnit)
}

type CalcAndSettlement = ReturnType<typeof computeCalcAndSettlement>

function buildSaleHeader(
  input: BuildFinalizeSaleInput,
  { calc, settlement }: CalcAndSettlement,
): FinalizeSalePayloadV2['sale'] {
  const { cart } = input
  const billDiscType = cart.billDiscount?.type ?? null
  const billDiscPct =
    billDiscType === 'PERCENT' ? (cart.billDiscount?.pct ?? null) : null
  const billDiscInput =
    billDiscType === 'NOMINAL' ? (cart.billDiscount?.input ?? null) : null
  const billApprovedBy =
    input.billDiscountApprovedBy ?? cart.billDiscount?.approvedBy ?? null

  return {
    id: input.saleId,
    shift_id: input.deviceMeta.shiftId,
    created_by: input.deviceMeta.staffId,
    created_at_device: input.deviceMeta.createdAtDevice,
    clock_offset_ms: input.deviceMeta.clockOffsetMs,
    occurred_at: input.deviceMeta.occurredAt,
    business_date: input.deviceMeta.businessDate,
    outlet_timezone: input.outletMeta.timezone,
    invoice_no: input.invoice.invoiceNo,
    invoice_prefix: input.invoice.prefix,
    invoice_period: input.invoice.period,
    invoice_seq: input.invoice.seq,
    legal_entity_id: input.outletMeta.legalEntityId,
    legal_entity_npwp: input.outletMeta.legalEntityNpwp,
    legal_entity_is_pkp: input.outletMeta.legalEntityIsPkp,
    price_tax_mode: cart.config.priceTaxMode,
    tax_profile: cart.config.taxProfile,
    tax_rate: cart.config.taxRate,
    ...(cart.config.taxProfile === 'PPN_PB1'
      ? {
          ppn_rate: cart.config.ppnRate ?? '0',
          pb1_rate: cart.config.pb1Rate ?? '0',
        }
      : {}),
    tax_rate_id: cart.taxRateId,
    service_charge_rate: cart.config.serviceChargeEnabled
      ? cart.config.serviceChargeRate
      : '0',
    service_charge_taxable: cart.config.serviceChargeTaxable,
    cash_rounding_unit: cart.cashRoundingUnit,
    receipt_locale: input.outletMeta.receiptLocale,
    currency: 'IDR',
    gross_total: calc.grossTotal,
    line_discount_total: calc.lineDiscountTotal,
    bill_discount_type: billDiscType,
    bill_discount_pct: billDiscPct,
    bill_discount_input: billDiscInput,
    bill_discount_total: calc.billDiscountTotal,
    discount_approved_by: billApprovedBy,
    net_subtotal: calc.netSubtotal,
    service_charge: calc.serviceCharge,
    tax_base: calc.taxBase,
    tax_amount: calc.taxAmount,
    dpp: calc.dpp,
    grand_total: calc.grandTotal,
    rounding: settlement.rounding,
    customer_name: cart.customer?.name ? cart.customer.name.slice(0, 80) : null,
    customer_phone: cart.customer?.phone ? cart.customer.phone.slice(0, 20) : null,
    catalog_cursor: input.deviceMeta.catalogCursor,
    bill_id: cart.billId ?? null,
    bill_ref: cart.billRef ?? null,
  }
}

function buildShareLine(
  cart: CartState,
  line: CartLine,
  lineId: string,
): FinalizeLine {
  const shareCalc = cart.equalShare!.calc
  const group =
    line.shareGroupIndex !== undefined ? cart.equalShare!.groups?.[line.shareGroupIndex] : undefined
  // A PPN_PB1 share line carries the figures of one tax group; the first group also carries the discounts.
  const isFirst = (line.shareGroupIndex ?? 0) === 0
  const lineDiscount = group && !isFirst ? ZERO : shareCalc.lineDiscountTotal
  const billDiscount = group && !isFirst ? ZERO : shareCalc.billDiscountTotal
  const net = group ? group.netSubtotal : shareCalc.netSubtotal
  const lineGross = toMoney(net + lineDiscount + billDiscount)
  const lineNet = toMoney(net + billDiscount)
  return {
    id: lineId,
    line_no: line.lineNo,
    line_kind: 'SHARE',
    product_id: null,
    sku_id: null,
    uom_id: null,
    sku_code: line.skuCode,
    item_name: line.itemName,
    uom_code: line.uomCode,
    qty: line.qty,
    conversion_factor: line.conversionFactor,
    qty_base: line.qtyBase,
    unit_price: lineNet,
    price_source: line.priceSource,
    is_open_price: false,
    taxable: line.taxable,
    ...(line.taxCode ? { tax_code: line.taxCode } : {}),
    product_type: null,
    track_stock: null,
    discount_type: null,
    discount_pct: null,
    discount_input: null,
    discount_approved_by: null,
    line_gross: lineGross,
    line_discount: lineDiscount,
    line_net: lineNet,
    bill_discount_alloc: billDiscount,
    service_alloc: group ? group.serviceCharge : shareCalc.serviceCharge,
    tax_alloc: group ? group.taxAmount : shareCalc.taxAmount,
    note: null,
    source_bill_item_id: null,
    modifiers: [],
  }
}

function buildStockBasisLine(line: CartLine, lineId: string): FinalizeLine {
  return {
    id: lineId,
    line_no: line.lineNo,
    line_kind: 'STOCK_BASIS',
    product_id: line.productId,
    sku_id: line.skuId,
    uom_id: line.uomId,
    sku_code: line.skuCode,
    item_name: line.variantLabel ? `${line.itemName} — ${line.variantLabel}` : line.itemName,
    uom_code: line.uomCode,
    qty: line.qty,
    conversion_factor: line.conversionFactor,
    qty_base: line.qtyBase,
    unit_price: 0,
    price_source: line.priceSource,
    is_open_price: false,
    taxable: line.taxable,
    ...typeSnapshotOf(line),
    discount_type: null,
    discount_pct: null,
    discount_input: null,
    discount_approved_by: null,
    line_gross: 0,
    line_discount: 0,
    line_net: 0,
    bill_discount_alloc: 0,
    service_alloc: 0,
    tax_alloc: 0,
    note: null,
    source_bill_item_id: line.sourceBillItemId ?? null,
    modifiers: (line.modifiers ?? []).map((m) => ({
      modifier_id: m.modifier_id,
      name: m.name,
      price_delta: m.price_delta,
      qty: m.qty,
    })),
  }
}

function buildItemLine(
  line: CartLine,
  lineId: string,
  lineCalc: CalcAndSettlement['calc']['lines'][number],
): FinalizeLine {
  const dType = line.discount?.type ?? null
  return {
    id: lineId,
    line_no: line.lineNo,
    line_kind: 'ITEM',
    product_id: line.productId,
    sku_id: line.skuId,
    uom_id: line.uomId,
    sku_code: line.skuCode,
    item_name: line.variantLabel ? `${line.itemName} — ${line.variantLabel}` : line.itemName,
    uom_code: line.uomCode,
    qty: line.qty,
    conversion_factor: line.conversionFactor,
    qty_base: line.qtyBase,
    unit_price: line.unitPrice,
    price_source: line.priceSource,
    is_open_price: line.isOpenPrice,
    taxable: line.taxable,
    ...(line.taxCode ? { tax_code: line.taxCode } : {}),
    ...typeSnapshotOf(line),
    discount_type: dType,
    discount_pct: dType === 'PERCENT' ? (line.discount?.pct ?? null) : null,
    discount_input: dType === 'NOMINAL' ? (line.discount?.input ?? null) : null,
    discount_approved_by: line.discount?.approvedBy ?? null,
    line_gross: lineCalc.lineGross,
    line_discount: lineCalc.lineDiscount,
    line_net: lineCalc.lineNet,
    bill_discount_alloc: lineCalc.billDiscountAlloc,
    service_alloc: lineCalc.serviceAlloc,
    tax_alloc: lineCalc.taxAlloc,
    note: line.note ? line.note.slice(0, 200) : null,
    source_bill_item_id: line.sourceBillItemId ?? null,
    scanned_barcode: line.scannedBarcode ?? null,
    modifiers: (line.modifiers ?? []).map((m) => ({
      modifier_id: m.modifier_id,
      name: m.name,
      price_delta: m.price_delta,
      qty: m.qty,
    })),
  }
}

function buildLinesPayload(
  input: BuildFinalizeSaleInput,
  calc: CalcAndSettlement['calc'],
): FinalizeSalePayloadV2['lines'] {
  const { cart } = input
  return cart.lines.map((line, i) => {
    const kind = line.lineKind ?? 'ITEM'
    if (kind === 'SHARE') return buildShareLine(cart, line, input.lineIds[i]!)
    if (kind === 'STOCK_BASIS') return buildStockBasisLine(line, input.lineIds[i]!)
    return buildItemLine(line, input.lineIds[i]!, calc.lines[i]!)
  })
}

function buildPaymentsPayload(
  input: BuildFinalizeSaleInput,
  settlement: CalcAndSettlement['settlement'],
): FinalizeSalePayloadV2['payments'] {
  return settlement.payments.map((applied, i) => {
    const src = input.payments[i]!
    const isLast = i === settlement.payments.length - 1
    const isSettler = applied.kind === 'CASH' && isLast
    return {
      id: input.paymentIds[i]!,
      seq: i + 1,
      method_id: src.methodId,
      method_code: applied.methodCode,
      method_name: src.methodName,
      method_kind: applied.kind,
      amount_applied: applied.applied,
      cash_tendered: applied.kind === 'CASH' ? applied.tendered : null,
      change_given: applied.kind === 'CASH' ? applied.change : null,
      reference: applied.reference,
      is_rounding_settler: isSettler,
    }
  })
}

/** Re-computes the sale from the cart and compares it with the stored (parsed) header; equal-share skips it. */
function verifyBuiltSale(
  cart: CartState,
  rawPayments: readonly PaymentInput[],
  parsedPayload: FinalizeSalePayloadV2,
  { calc, settlement }: CalcAndSettlement,
): VerifyResult {
  if (cart.equalShare) return { ok: true, diffs: [] }
  return verifySale({
    input: toCalcInput(cart),
    payments: rawPayments,
    cashRoundingUnit: cart.cashRoundingUnit,
    stored: {
      grossTotal: toMoney(parsedPayload.sale.gross_total),
      lineDiscountTotal: toMoney(parsedPayload.sale.line_discount_total),
      billDiscountTotal: toMoney(parsedPayload.sale.bill_discount_total),
      netSubtotal: toMoney(parsedPayload.sale.net_subtotal),
      serviceCharge: toMoney(parsedPayload.sale.service_charge),
      taxBase: toMoney(parsedPayload.sale.tax_base),
      taxAmount: toMoney(parsedPayload.sale.tax_amount),
      dpp: toMoney(parsedPayload.sale.dpp),
      grandTotal: toMoney(parsedPayload.sale.grand_total),
      rounding: toMoney(parsedPayload.sale.rounding),
      totalDue: settlement.totalDue,
      lines: calc.lines,
    },
  })
}

/**
 * Purely builds & verifies `FinalizeSalePayloadV2` plus local Dexie `sale`/`sale_line`/`sale_payment`
 * rows using one single `calcAndSettle` computation (BR-MNY-003, AD-14 Tahap A).
 */
export function buildFinalizeSalePayload(input: BuildFinalizeSaleInput): BuiltFinalizeSale {
  const { cart, payments: payEntries } = input
  if (input.lineIds.length !== cart.lines.length) {
    throw new Error('lineIds length mismatch')
  }
  if (input.paymentIds.length !== payEntries.length) {
    throw new Error('paymentIds length mismatch')
  }

  const rawPayments: PaymentInput[] = payEntries.map((p) => ({
    methodCode: p.methodCode,
    kind: p.kind,
    amount: p.amount,
    reference: p.reference ?? null,
  }))

  const computed = computeCalcAndSettlement(cart, rawPayments)
  const { calc, settlement } = computed

  const rawPayload: FinalizeSalePayloadV2 = {
    sale: buildSaleHeader(input, computed),
    lines: buildLinesPayload(input, calc),
    payments: buildPaymentsPayload(input, settlement),
  }

  const schema = COMMAND_PAYLOAD_SCHEMAS.FinalizeSale[SCHEMA_VERSION]
  if (!schema) throw new Error(`Missing FinalizeSale schema for v${SCHEMA_VERSION}`)
  const parsedPayload = schema.parse(rawPayload) as FinalizeSalePayloadV2

  const verifyResult = verifyBuiltSale(cart, rawPayments, parsedPayload, computed)

  const saleRecord: SaleRecord = {
    ...parsedPayload.sale,
    tenant_id: input.deviceMeta.tenantId,
    outlet_id: input.deviceMeta.outletId,
    register_id: input.deviceMeta.registerId,
    device_id: input.deviceMeta.deviceId,
    status: 'PAID',
    total_due: settlement.totalDue,
    sync_status: 'PENDING',
    synced_at: null,
    server_result: null,
    print_state: 'QUEUED',
  }

  const lineRecords: SaleLineRecord[] = parsedPayload.lines.map((l) => ({
    ...l,
    sale_id: input.saleId,
  }))

  const paymentRecords: SalePaymentRecord[] = parsedPayload.payments.map((p) => ({
    ...p,
    sale_id: input.saleId,
    shift_id: input.deviceMeta.shiftId,
  }))

  return {
    payload: parsedPayload,
    verifyResult,
    saleRecord,
    lineRecords,
    paymentRecords,
  }
}
