import '@tanstack/react-start/server-only'
import { parseCommandPayload, type FinalizeCreditNotePayloadV1, type FlagCode } from '~/lib/contracts'
import { parseQty, toMoney } from '~/lib/kernel'
import { recomputeRecapIfClosed } from '~/modules/shift/public'
import {
  createAttentionItem,
  createDataFlag,
  type CommandContext,
  type CommandHandler,
} from '~/modules/sync/public'
import type { TenantTx } from '~/server/db'
import { assertCreditNoteAcceptable, lockReturnedLines, type LockedReturnLines } from './credit-note.checks'
import { insertCreditNoteFacts, persistCreditNoteCosts } from './credit-note.repo'
import { verifyCreditNoteFigures } from './credit-note.verify'
import { registerReceivedNumber } from './invoice-series.service'
import { getSaleStockPort } from './stock-port'

async function returnCreditNoteStock(
  tx: TenantTx,
  ctx: CommandContext,
  payload: FinalizeCreditNotePayloadV1,
  { saleStockInfo, priorStockReturns }: LockedReturnLines,
): Promise<void> {
  const cn = payload.credit_note
  const tenantId = ctx.device.tenantId
  const stockReturn = await getSaleStockPort().applyReturn(tx, {
    tenantId,
    outletId: ctx.device.outletId,
    occurredAt: cn.occurred_at,
    businessDate: cn.business_date,
    processedAt: ctx.receivedAtIso,
    commandId: ctx.commandId,
    actorId: cn.created_by,
    lines: payload.lines.map((l) => {
      const info = saleStockInfo.get(l.sale_line_id)
      const prior = priorStockReturns.get(l.sale_line_id)
      return {
        creditNoteLineId: l.id,
        lineNo: l.line_no,
        saleLineId: l.sale_line_id,
        skuId: info?.skuId ?? null,
        productType: info?.productType ?? null,
        disposition: l.disposition,
        qtyReturnedBase: parseQty(l.qty_returned_base),
        saleQtyBase: parseQty(info?.qtyBase ?? '0'),
        costSnapshot: info?.costSnapshot == null ? null : toMoney(info.costSnapshot),
        returnedQtyBefore: parseQty(prior?.qty ?? '0'),
        costReturnedBefore: toMoney(prior?.cost ?? 0),
      }
    }),
  })
  await persistCreditNoteCosts(
    tx,
    tenantId,
    stockReturn.lines.map((l) => ({
      creditNoteLineId: l.creditNoteLineId,
      costReturned: l.costReturned,
    })),
  )
}

async function flagSeriesConflict(
  tx: TenantTx,
  ctx: CommandContext,
  cn: FinalizeCreditNotePayloadV1['credit_note'],
  conflictIdx: number,
): Promise<void> {
  const tenantId = ctx.device.tenantId
  await createDataFlag(tx, {
    tenantId,
    outletId: ctx.device.outletId,
    businessDate: cn.business_date,
    flagCode: 'NOMOR_KONFLIK',
    entityType: 'CREDIT_NOTE',
    entityId: cn.id,
    commandId: ctx.commandId,
    detail: {
      cn_seq: cn.cn_seq,
      conflict_idx: conflictIdx,
    },
  })
  await createAttentionItem(tx, ctx, {
    commandType: 'FinalizeCreditNote',
    reasonClass: 'STRUCTURAL',
    reasonCode: 'SERIES_CONFLICT',
    detail: `Duplicate credit note sequence ${cn.cn_period}-${cn.cn_seq} assigned -D${conflictIdx}`,
    payload: {
      credit_note_id: cn.id,
      cn_seq: cn.cn_seq,
      conflict_idx: conflictIdx,
    },
  })
}

/**
 * Handles `FinalizeCreditNote`: validates structural integrity, return window,
 * serialized cumulative return quantities across `sale_line FOR UPDATE`, assigns `NK` series
 * (or `-Dn` on collision), and verifies arithmetic without mutating client figures (BR-RTR-001..009, V-18).
 */
export const finalizeCreditNoteCommandHandler: CommandHandler<
  FinalizeCreditNotePayloadV1,
  TenantTx
> = {
  type: 'FinalizeCreditNote',

  parse(payload: unknown, schemaVersion: number): FinalizeCreditNotePayloadV1 {
    return parseCommandPayload(
      'FinalizeCreditNote',
      schemaVersion,
      payload,
    ) as FinalizeCreditNotePayloadV1
  },

  async handle(
    tx: TenantTx,
    ctx: CommandContext,
    payload: FinalizeCreditNotePayloadV1,
  ): Promise<Record<string, unknown>> {
    const cn = payload.credit_note
    const tenantId = ctx.device.tenantId

    // 1. Structural & reference validation
    const originalSale = await assertCreditNoteAcceptable(tx, ctx, payload)

    // 2. Lock original sale lines FOR UPDATE (ascending ID order) & enforce cumulative qty
    const returned = await lockReturnedLines(tx, ctx, payload, originalSale.id)

    // 3. Assign CREDIT_NOTE invoice_series sequence & detect/fill gaps or -Dn conflict
    const seriesOutcome = await registerReceivedNumber(tx, {
      tenantId,
      outletId: ctx.device.outletId,
      registerId: ctx.device.registerId,
      docType: 'CREDIT_NOTE',
      docId: cn.id,
      prefix: cn.cn_prefix,
      period: cn.cn_period,
      seq: cn.cn_seq,
      receivedAtIso: ctx.receivedAtIso,
    })

    // 4. Insert credit note facts identically to client payload
    await insertCreditNoteFacts(tx, {
      ctx,
      payload,
      finalCnNo: seriesOutcome.finalNo,
      cnConflictIdx: seriesOutcome.conflictIdx,
    })

    // 4b. Return stock: KEMBALI_STOK creates RETURN_IN and cost_returned (BR-HPP-007).
    // A voided original already had its stock moved back by the void: record the money only.
    if (originalSale.status !== 'VOID') {
      await returnCreditNoteStock(tx, ctx, payload, returned)
    }

    const flags = new Set<FlagCode>()

    if (seriesOutcome.isConflict) {
      await flagSeriesConflict(tx, ctx, cn, seriesOutcome.conflictIdx)
      flags.add('NOMOR_KONFLIK')
    }

    // 5. Verify credit note calculations without mutating client amounts
    const verified = verifyCreditNoteFigures(payload, returned)
    if (!verified.ok && !returned.exceedsSold) {
      await createDataFlag(tx, {
        tenantId,
        outletId: ctx.device.outletId,
        businessDate: cn.business_date,
        flagCode: 'SELISIH_HITUNG',
        entityType: 'CREDIT_NOTE',
        entityId: cn.id,
        diffAmount: verified.diffAmount,
        commandId: ctx.commandId,
        detail: { paths: verified.paths },
      })
      flags.add('SELISIH_HITUNG')
    }

    // 6. Recompute closed shift recap if refund occurred on a closed shift
    await recomputeRecapIfClosed(tx, cn.shift_id, ctx.receivedAtIso)

    return {
      credit_note_id: cn.id,
      cn_no: seriesOutcome.finalNo,
      cn_conflict_idx: seriesOutcome.conflictIdx,
      flags: [...flags],
    }
  },
}
