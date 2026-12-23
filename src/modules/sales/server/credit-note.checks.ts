import '@tanstack/react-start/server-only'
import type { FinalizeCreditNotePayloadV1 } from '~/lib/contracts'
import { addQty, cmpQty, formatInvoiceNo, invoicePeriod, parseQty } from '~/lib/kernel'
import { isWithinReturnWindow } from '~/lib/sales-calc'
import { findMissingAppUserId, findMissingPaymentMethodId } from '~/modules/identity/public'
import { getShiftForCommand } from '~/modules/shift/public'
import { CommandRejected, type CommandContext } from '~/modules/sync/public'
import type { TenantTx } from '~/server/db'
import {
  findOriginalSaleForCreditNote,
  loadSaleLineStockInfo,
  lockSaleLinesOrderedForUpdate,
  sumPriorCreditNoteReturns,
} from './credit-note.repo'
import { loadReturnedTotals } from './sale.repo'

/**
 * Rejects a credit note whose figures, number or references do not hold together, or whose
 * original sale may no longer be returned. Returns that original sale.
 */
export async function assertCreditNoteAcceptable(
  tx: TenantTx,
  ctx: CommandContext,
  payload: FinalizeCreditNotePayloadV1,
) {
  const cn = payload.credit_note
  const tenantId = ctx.device.tenantId

  const totalRefundApplied = payload.refunds.reduce((sum, r) => sum + r.amount_applied, 0)
  const expectedRefundTotal = cn.refund_gross + cn.rounding
  if (totalRefundApplied !== expectedRefundTotal) {
    throw new CommandRejected(
      'STRUCTURAL',
      'PAYMENT_MISMATCH',
      `Refund total ${totalRefundApplied} != due ${expectedRefundTotal}`,
    )
  }

  if (cn.cn_period !== invoicePeriod(cn.business_date)) {
    throw new CommandRejected(
      'STRUCTURAL',
      'VALIDATION_FAILED',
      `cn_period ${cn.cn_period} mismatches business_date ${cn.business_date}`,
    )
  }

  let formattedExpectedCnNo: string
  try {
    formattedExpectedCnNo = formatInvoiceNo({
      prefix: cn.cn_prefix,
      kind: 'CREDIT_NOTE',
      period: cn.cn_period,
      seq: cn.cn_seq,
    })
  } catch {
    throw new CommandRejected(
      'STRUCTURAL',
      'VALIDATION_FAILED',
      'Invalid cn_prefix/period/seq components',
    )
  }
  if (cn.cn_no !== formattedExpectedCnNo) {
    throw new CommandRejected(
      'STRUCTURAL',
      'VALIDATION_FAILED',
      `cn_no ${cn.cn_no} mismatches ${formattedExpectedCnNo}`,
    )
  }

  const shift = await getShiftForCommand(tx, cn.shift_id)
  if (!shift) {
    throw new CommandRejected('STRUCTURAL', 'UNKNOWN_REFERENCE', `Unknown shift_id ${cn.shift_id}`)
  }
  if (shift.registerId !== ctx.device.registerId) {
    throw new CommandRejected(
      'AUTHORIZATION',
      'FORBIDDEN',
      'Credit note shift belongs to another register',
    )
  }

  const missingUser = await findMissingAppUserId(tx, tenantId, [cn.created_by, cn.approved_by])
  if (missingUser) {
    throw new CommandRejected('STRUCTURAL', 'UNKNOWN_REFERENCE', `Unknown user_id ${missingUser}`)
  }

  const missingMethod = await findMissingPaymentMethodId(
    tx,
    tenantId,
    payload.refunds.map((r) => r.method_id),
  )
  if (missingMethod) {
    throw new CommandRejected(
      'STRUCTURAL',
      'UNKNOWN_REFERENCE',
      `Unknown method_id ${missingMethod}`,
    )
  }

  const originalSale = await findOriginalSaleForCreditNote(tx, tenantId, cn.original_sale_id)
  if (!originalSale) {
    throw new CommandRejected(
      'STRUCTURAL',
      'UNKNOWN_REFERENCE',
      `Unknown original_sale_id ${cn.original_sale_id}`,
    )
  }
  const override = ctx.overrideReturnChecks === true
  if (originalSale.status === 'VOID' && !override) {
    throw new CommandRejected('STRUCTURAL', 'RETURN_ORIGINAL_VOID', 'ORIGINAL_VOID')
  }

  if (!override && !isWithinReturnWindow(originalSale.businessDate, cn.business_date)) {
    throw new CommandRejected('STRUCTURAL', 'RETURN_WINDOW_EXPIRED', 'RETURN_WINDOW')
  }

  return originalSale
}

/** Locks the original sale lines and checks the returned quantity against what was sold. */
export async function lockReturnedLines(
  tx: TenantTx,
  ctx: CommandContext,
  payload: FinalizeCreditNotePayloadV1,
  originalSaleId: string,
) {
  const tenantId = ctx.device.tenantId
  const override = ctx.overrideReturnChecks === true

  const saleLineIds = payload.lines.map((l) => l.sale_line_id)
  const lockedLines = await lockSaleLinesOrderedForUpdate(tx, tenantId, saleLineIds)
  const priorReturns = await sumPriorCreditNoteReturns(tx, tenantId, saleLineIds)
  // Total COGS and KEMBALI_STOK qty before this return (read before this return's lines are written).
  const priorStockReturns = await loadReturnedTotals(tx, tenantId, saleLineIds)
  const saleStockInfo = await loadSaleLineStockInfo(tx, tenantId, saleLineIds)

  const incomingQtyPerLine = new Map<string, ReturnType<typeof parseQty>>()
  for (const line of payload.lines) {
    const orig = lockedLines.get(line.sale_line_id)
    if (!orig || orig.saleId !== originalSaleId) {
      throw new CommandRejected(
        'STRUCTURAL',
        'UNKNOWN_REFERENCE',
        `Unknown or mismatched sale_line_id ${line.sale_line_id}`,
      )
    }

    if (orig.lineKind === 'SHARE' && line.disposition !== null) {
      throw new CommandRejected(
        'STRUCTURAL',
        'VALIDATION_FAILED',
        'disposition must be null for SHARE line',
      )
    }
    if (orig.lineKind !== 'SHARE' && line.disposition === null) {
      throw new CommandRejected(
        'STRUCTURAL',
        'VALIDATION_FAILED',
        'disposition is required for non-SHARE line',
      )
    }

    const prevIncoming = incomingQtyPerLine.get(line.sale_line_id) ?? parseQty('0')
    incomingQtyPerLine.set(line.sale_line_id, addQty(prevIncoming, parseQty(line.qty_returned)))
  }

  // Only true for a manually accepted return: there are then no reference figures to verify against.
  let exceedsSold = false
  for (const [saleLineId, addQtyTotal] of incomingQtyPerLine.entries()) {
    const orig = lockedLines.get(saleLineId)!
    const priorQty = parseQty(priorReturns.get(saleLineId)?.qtyReturnedSum ?? '0')
    const newCumulative = addQty(priorQty, addQtyTotal)
    if (cmpQty(newCumulative, parseQty(orig.qty)) > 0) {
      exceedsSold = true
      if (override) continue
      throw new CommandRejected(
        'STRUCTURAL',
        'RETURN_EXCEEDS_QTY',
        `Cumulative return qty ${newCumulative} exceeds sold ${orig.qty}`,
      )
    }
  }

  return { saleLineIds, lockedLines, priorReturns, priorStockReturns, saleStockInfo, exceedsSold }
}

export type LockedReturnLines = Awaited<ReturnType<typeof lockReturnedLines>>
