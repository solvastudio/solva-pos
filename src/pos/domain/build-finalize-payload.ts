import {
  COMMAND_PAYLOAD_SCHEMAS,
  SCHEMA_VERSION,
  type FinalizeSalePayloadV2,
} from '~/lib/contracts'
import { toMoney, type Money } from '~/lib/kernel'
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

  const isEqualShare = Boolean(cart.equalShare)
  const calc = cart.equalShare
    ? { ...cart.equalShare.calc, lines: [] as const }
    : calcAndSettle(toCalcInput(cart), rawPayments, cart.cashRoundingUnit).calc
  const settlement = cart.equalShare
    ? settlePayments({
        grandTotal: cart.equalShare.calc.grandTotal,
        cashRoundingUnit: cart.cashRoundingUnit,
        payments: rawPayments,
      })
    : calcAndSettle(toCalcInput(cart), rawPayments, cart.cashRoundingUnit).settlement

  const billDiscType = cart.billDiscount?.type ?? null
  const billDiscPct =
    billDiscType === 'PERCENT' ? (cart.billDiscount?.pct ?? null) : null
  const billDiscInput =
    billDiscType === 'NOMINAL' ? (cart.billDiscount?.input ?? null) : null
  const billApprovedBy =
    input.billDiscountApprovedBy ?? cart.billDiscount?.approvedBy ?? null

  const saleHeader: FinalizeSalePayloadV2['sale'] = {
    id: input.saleId,
    shift_id: input.deviceMeta.shiftId,
    created_by: input.deviceMeta.staffId,
    created_at_device: input.deviceMeta.createdAtDevice,
    clock_offset_ms: input.deviceMeta.clockOffsetMs,
    occurred_at: input.deviceMeta.occurredAt,
    business_date: input.deviceMeta.businessDate,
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

  const linesPayload: FinalizeSalePayloadV2['lines'] = cart.lines.map((line, i) => {
    const kind = line.lineKind ?? 'ITEM'
    if (kind === 'SHARE') {
      const shareCalc = cart.equalShare!.calc
      const lineGross = toMoney(
        shareCalc.netSubtotal + shareCalc.lineDiscountTotal + shareCalc.billDiscountTotal,
      )
      const lineNet = toMoney(shareCalc.netSubtotal + shareCalc.billDiscountTotal)
      return {
        id: input.lineIds[i]!,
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
        product_type: null,
        track_stock: null,
        discount_type: null,
        discount_pct: null,
        discount_input: null,
        discount_approved_by: null,
        line_gross: lineGross,
        line_discount: shareCalc.lineDiscountTotal,
        line_net: lineNet,
        bill_discount_alloc: shareCalc.billDiscountTotal,
        service_alloc: shareCalc.serviceCharge,
        tax_alloc: shareCalc.taxAmount,
        note: null,
        source_bill_item_id: null,
        modifiers: [],
      }
    }

    if (kind === 'STOCK_BASIS') {
      return {
        id: input.lineIds[i]!,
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

    const lineCalc = calc.lines[i]!
    const dType = line.discount?.type ?? null
    return {
      id: input.lineIds[i]!,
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
  })

  const paymentsPayload: FinalizeSalePayloadV2['payments'] = settlement.payments.map(
    (applied, i) => {
      const src = payEntries[i]!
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
    },
  )

  const rawPayload: FinalizeSalePayloadV2 = {
    sale: saleHeader,
    lines: linesPayload,
    payments: paymentsPayload,
  }

  const schema = COMMAND_PAYLOAD_SCHEMAS.FinalizeSale[SCHEMA_VERSION]
  if (!schema) throw new Error(`Missing FinalizeSale schema for v${SCHEMA_VERSION}`)
  const parsedPayload = schema.parse(rawPayload) as FinalizeSalePayloadV2

  const verifyResult: VerifyResult = isEqualShare
    ? { ok: true, diffs: [] }
    : verifySale({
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
