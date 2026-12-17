import {
  AppendAuditPayloadV1,
  FinalizeCreditNotePayloadV1,
  type ReturnDisposition,
} from '~/lib/contracts'
import {
  cmpQty,
  formatInvoiceNo,
  invoicePeriod,
  normalizeQty,
  parseQty,
  qtyToBase,
  toMoney,
  type Money,
  type OutletTimezone,
} from '~/lib/kernel'
import type { ReturnLineInput } from '~/lib/sales-calc'
import type {
  CreditNoteLineRecord,
  CreditNoteRecord,
  CreditNoteRefundRecord,
  MetaValueMap,
  PrintJobRecord,
  UomRecord,
} from '../db/types'
import { computeRemainingReturnQty } from './return-eligibility'
import { planRefund, type NonCashTender, type RefundMethodRef } from './return-refund'

export type CreateCreditNoteErrorCode =
  | 'DEVICE_NOT_PAIRED'
  | 'INVOICE_NOT_FOUND'
  | 'INVOICE_VOIDED'
  | 'OUTSIDE_RETURN_WINDOW'
  | 'SELF_APPROVAL_FORBIDDEN'
  | 'SHIFT_REQUIRED'
  | 'PREFIX_NOT_CONFIGURED'
  | 'EMPTY_RETURN'
  | 'EXCEEDS_REMAINING_QTY'
  | 'FRACTION_NOT_ALLOWED'
  | 'REASON_REQUIRED'

export class CreateCreditNoteError extends Error {
  readonly code: CreateCreditNoteErrorCode

  constructor(code: CreateCreditNoteErrorCode, message: string) {
    super(message)
    this.name = 'CreateCreditNoteError'
    this.code = code
  }
}

export interface CreditNoteReturnLineRequest {
  saleLineId: string
  qtyReturn: string
  disposition?: ReturnDisposition
}

/** One line of the original invoice, with everything already returned against it. */
export interface SourceSaleLine {
  id: string
  uomId: string | null
  itemName: string
  uomCode: string
  qty: string
  conversionFactor: string
  originalNet: number
  originalSc: number
  originalTax: number
  returnedQty: string
  returnedNet: number
  returnedSc: number
  returnedTax: number
  defaultDisposition: ReturnDisposition
  lineKind: CreditNoteLineRecord['line_kind']
  taxCode: CreditNoteLineRecord['tax_code']
}

export interface ReturnSourceSnapshot {
  sale: {
    id: string
    invoiceNo: string
    businessDate: string
    status: string
    priceTaxMode: 'INCLUSIVE' | 'EXCLUSIVE'
    cashRoundingUnit: 0 | 100 | 500 | 1000
    receiptLocale: 'id-ID' | 'en-US'
    originalTax: CreditNoteRecord['original_tax']
  }
  lineById: ReadonlyMap<string, SourceSaleLine>
  tenders: NonCashTender[]
}

export interface CreditNoteDraftInput {
  lines: readonly CreditNoteReturnLineRequest[]
  reasonCode: string
  reasonText?: string | null
  staffId: string
  approverId: string
  refundMethod: RefundMethodRef & { kind: 'CASH' | 'NON_CASH'; reference?: string | null }
  /** "Original method" refund: fill the non-cash tenders first; `refundMethod` (cash) takes the rest (BR-RTR-007). */
  toOriginalMethod?: boolean
  /** Outcome of the pre-return server check, kept in the audit entry (BR-RTR-011). */
  serverCheck?: 'CHECKED' | 'SKIPPED'
}

export interface CreditNoteDraftContext {
  device: Pick<MetaValueMap['device'], 'tenant_id' | 'outlet_id' | 'register_id' | 'device_id'>
  shiftId: string
  outletTimezone: OutletTimezone
  clockOffsetMs: number
  occurredAt: string
  createdAtDevice: string
  businessDate: string
  prefix: string
  receiptLocale: string | undefined
  uoms: readonly UomRecord[]
  newId: () => string
}

/** Builds every record and command payload of one credit note. Reads nothing and writes nothing. */
export function buildCreditNote(
  input: CreditNoteDraftInput,
  source: ReturnSourceSnapshot,
  ctx: CreditNoteDraftContext,
) {
  const { sale, lineById } = source
  const uomMap = new Map(ctx.uoms.map((u) => [u.id, u]))
  const calcInputs: ReturnLineInput[] = []
  const picked: { line: SourceSaleLine; qtyReturn: string; qtyBase: string; disposition: ReturnDisposition }[] = []

  for (const reqLine of input.lines) {
    const src = lineById.get(reqLine.saleLineId)
    if (!src) {
      throw new CreateCreditNoteError('INVOICE_NOT_FOUND', `Line ${reqLine.saleLineId} not found`)
    }
    const qtyRet = parseQty(reqLine.qtyReturn.trim().replace(',', '.'))
    const remaining = computeRemainingReturnQty(src.qty, src.returnedQty)
    if (cmpQty(qtyRet, parseQty('0')) <= 0 || cmpQty(qtyRet, remaining) > 0) {
      throw new CreateCreditNoteError(
        'EXCEEDS_REMAINING_QTY',
        `Return qty ${qtyRet} exceeds remaining ${remaining}`,
      )
    }
    const uomRec = src.uomId ? uomMap.get(src.uomId) : undefined
    let qtyBase: string
    try {
      qtyBase = qtyToBase({
        qty: qtyRet,
        factor: parseQty(src.conversionFactor),
        allowFraction: uomRec?.allow_fraction ?? false,
      })
    } catch {
      throw new CreateCreditNoteError(
        'FRACTION_NOT_ALLOWED',
        'Fractional return quantity is not allowed for base unit',
      )
    }

    calcInputs.push({
      qtySold: parseQty(src.qty),
      qtyAlreadyReturned: parseQty(src.returnedQty),
      qtyReturn: qtyRet,
      originalNet: toMoney(src.originalNet),
      originalScAlloc: toMoney(src.originalSc),
      originalTaxAlloc: toMoney(src.originalTax),
      returnedSoFar: {
        net: toMoney(src.returnedNet),
        sc: toMoney(src.returnedSc),
        tax: toMoney(src.returnedTax),
      },
    })
    picked.push({
      line: src,
      qtyReturn: normalizeQty(qtyRet),
      qtyBase: normalizeQty(parseQty(qtyBase)),
      disposition: reqLine.disposition ?? src.defaultDisposition,
    })
  }

  const plan = planRefund({
    lines: calcInputs,
    priceTaxMode: sale.priceTaxMode,
    cashRoundingUnit: sale.cashRoundingUnit,
    method: input.refundMethod,
    nonCashTenders: input.toOriginalMethod ? source.tenders : undefined,
  })
  const calc = plan.calc
  const totalRefund: Money = plan.total
  const receiptLocale: 'id-ID' | 'en-US' = ctx.receiptLocale === 'en-US' ? 'en-US' : sale.receiptLocale
  const period = invoicePeriod(ctx.businessDate)
  const reasonCode = input.reasonCode.trim()
  const reasonText = input.reasonText?.trim() || null

  const cnId = ctx.newId()
  const auditCmdId = ctx.newId()
  const placeholderCnNo = formatInvoiceNo({
    prefix: ctx.prefix,
    kind: 'CREDIT_NOTE',
    period,
    seq: 1,
  })

  const payloadLines = calc.lines.map((cl, i) => ({
    id: ctx.newId(),
    line_no: i + 1,
    sale_line_id: picked[i]!.line.id,
    qty_returned: picked[i]!.qtyReturn,
    qty_returned_base: picked[i]!.qtyBase,
    refund_net: cl.net,
    refund_service: cl.sc,
    refund_tax: cl.tax,
    is_final_return: cl.isLast,
    disposition: picked[i]!.disposition,
  }))

  const payloadRefunds = plan.rows.map((r, i) => ({
    ...r,
    id: ctx.newId(),
    seq: i + 1,
    reference:
      r.method_kind === input.refundMethod.kind ? input.refundMethod.reference?.trim() || null : null,
  }))

  const payload = FinalizeCreditNotePayloadV1.parse({
    credit_note: {
      id: cnId,
      shift_id: ctx.shiftId,
      created_by: input.staffId,
      approved_by: input.approverId,
      created_at_device: ctx.createdAtDevice,
      clock_offset_ms: ctx.clockOffsetMs,
      occurred_at: ctx.occurredAt,
      business_date: ctx.businessDate,
      outlet_timezone: ctx.outletTimezone,
      cn_no: placeholderCnNo,
      cn_prefix: ctx.prefix,
      cn_period: period,
      cn_seq: 1,
      original_sale_id: sale.id,
      original_invoice_no: sale.invoiceNo,
      reason_code: reasonCode,
      reason_text: reasonText,
      price_tax_mode: sale.priceTaxMode,
      cash_rounding_unit: sale.cashRoundingUnit,
      receipt_locale: receiptLocale,
      net_total: calc.netTotal,
      service_total: calc.scTotal,
      tax_total: calc.taxTotal,
      refund_gross: calc.refundGross,
      rounding: calc.rounding,
    },
    lines: payloadLines,
    refunds: payloadRefunds,
  })

  const auditPayload = AppendAuditPayloadV1.parse({
    entry: {
      id: auditCmdId,
      action: 'return.created',
      entity_type: 'credit_note',
      entity_id: cnId,
      entity_label: sale.invoiceNo ?? null,
      before_data: { original_sale_id: sale.id },
      after_data: {
        total_refund: totalRefund,
        lines_count: payloadLines.length,
        ...(input.serverCheck ? { server_check: input.serverCheck } : {}),
      },
      reason_code: reasonCode,
      reason_text: reasonText,
      actor_user_id: input.staffId,
      approver_user_id: input.approverId,
      occurred_at_device: ctx.createdAtDevice,
      occurred_at: ctx.occurredAt,
      business_date: ctx.businessDate,
      related_command_id: cnId,
    },
  })

  const creditNote: CreditNoteRecord = {
    ...payload.credit_note,
    tenant_id: ctx.device.tenant_id,
    outlet_id: ctx.device.outlet_id,
    register_id: ctx.device.register_id,
    device_id: ctx.device.device_id,
    sync_status: 'PENDING',
    print_state: 'QUEUED',
    original_tax: sale.originalTax,
  }
  // payload.lines keeps the order of `picked`.
  const lines: CreditNoteLineRecord[] = payload.lines.map((l, i) => ({
    ...l,
    credit_note_id: cnId,
    item_name: picked[i]!.line.itemName,
    uom_code: picked[i]!.line.uomCode,
    line_kind: picked[i]!.line.lineKind,
    tax_code: picked[i]!.line.taxCode,
  }))
  const refunds: CreditNoteRefundRecord[] = payload.refunds.map((r) => ({
    ...r,
    credit_note_id: cnId,
    shift_id: ctx.shiftId,
  }))

  const printJob: PrintJobRecord = {
    id: ctx.newId(),
    kind: 'CREDIT_NOTE',
    status: 'QUEUED',
    entity_id: cnId,
    receipt_locale: receiptLocale,
    attempts: 0,
    last_error: null,
    created_at: ctx.occurredAt,
    updated_at: ctx.occurredAt,
  }

  return {
    creditNote,
    lines,
    refunds,
    totalRefund,
    payload,
    auditCommandId: auditCmdId,
    auditPayload,
    printJob,
    cnPeriod: period,
  }
}
