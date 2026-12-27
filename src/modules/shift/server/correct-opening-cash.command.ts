import '@tanstack/react-start/server-only'
import { parseCommandPayload, type CorrectOpeningCashPayloadV1 } from '~/lib/contracts'
import { findMissingAppUserId } from '~/modules/identity/public'
import { CommandRejected, type CommandContext, type CommandHandler } from '~/modules/sync/public'
import type { TenantTx } from '~/server/db'
import { recomputeShiftRecap } from './recap.service'
import { findShiftFullById, updateOpeningCashRow } from './shift.repo'

/**
 * Handles `CorrectOpeningCash`: updates the shift's opening float and recomputes the server recap
 * when the shift is already closed (BR-SHF-015).
 */
export const correctOpeningCashCommandHandler: CommandHandler<CorrectOpeningCashPayloadV1, TenantTx> = {
  type: 'CorrectOpeningCash',

  parse(payload: unknown, schemaVersion: number): CorrectOpeningCashPayloadV1 {
    return parseCommandPayload('CorrectOpeningCash', schemaVersion, payload) as CorrectOpeningCashPayloadV1
  },

  async handle(
    tx: TenantTx,
    ctx: CommandContext,
    payload: CorrectOpeningCashPayloadV1,
  ): Promise<Record<string, unknown>> {
    const shift = await findShiftFullById(tx, payload.shift_id)
    if (!shift) {
      throw new CommandRejected(
        'STRUCTURAL',
        'UNKNOWN_REFERENCE',
        `Unknown shift_id ${payload.shift_id}`,
      )
    }
    if (shift.registerId !== ctx.device.registerId) {
      throw new CommandRejected(
        'AUTHORIZATION',
        'FORBIDDEN',
        'Shift belongs to another register',
      )
    }

    const missing = await findMissingAppUserId(tx, ctx.device.tenantId, [
      payload.corrected_by,
      payload.approved_by,
    ])
    if (missing) {
      throw new CommandRejected('STRUCTURAL', 'UNKNOWN_REFERENCE', `Unknown user_id ${missing}`)
    }

    await updateOpeningCashRow(tx, {
      shiftId: shift.id,
      openingCash: payload.opening_cash,
    })

    if (shift.status !== 'OPEN') {
      await recomputeShiftRecap(tx, shift.id, ctx.receivedAtIso)
    }

    return {
      shift_id: shift.id,
    }
  },
}
