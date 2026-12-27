import { CorrectOpeningCashPayloadV1 } from '~/lib/contracts'
import { runtimeIdGenerator as defaultIdGen } from '~/lib/runtime-id'
import { listCashMovementsForShift } from '../../data/cash-movement.repo'
import { listCreditNoteRefundsForShift } from '../../data/credit-note.repo'
import { getMeta } from '../../data/meta.repo'
import { getUnackedOpenShiftCommandId, listSalesForShift } from '../../data/sale.repo'
import {
  commitOpeningCashCorrection,
  getOpenShiftForRegister,
  ShiftCountLockedError,
} from '../../data/shift.repo'
import type { SolvaDb } from '../../db/solva-db'
import type { ShiftRecord } from '../../db/types'
import { isOthersShift } from '../../domain/shift-access'
import { withResourceLock } from '../../locks/resource-lock'
import { trustedNowMs } from '../../session/device-state'
import { kickActiveSync } from '../../sync'
import { buildAudit } from '../audit/enqueue-audit'

export type CorrectOpeningCashErrorCode =
  | 'DEVICE_NOT_PAIRED'
  | 'SHIFT_NOT_OPEN'
  | 'SHIFT_NOT_OWNED'
  | 'HAS_ACTIVITY'
  | 'INVALID_AMOUNT'
  | 'UNCHANGED'
  | 'REASON_REQUIRED'

export class CorrectOpeningCashError extends Error {
  readonly code: CorrectOpeningCashErrorCode

  constructor(code: CorrectOpeningCashErrorCode, message: string) {
    super(message)
    this.name = 'CorrectOpeningCashError'
    this.code = code
  }
}

export async function correctOpeningCash(
  db: SolvaDb,
  input: { openingCash: number; staffId: string; approverId: string; reason: string },
  deps: { nowMs?: () => number; newId?: () => string } = {},
): Promise<ShiftRecord> {
  if (!Number.isSafeInteger(input.openingCash) || input.openingCash < 0) {
    throw new CorrectOpeningCashError('INVALID_AMOUNT', 'Opening cash must be integer >= 0')
  }
  const cleanReason = input.reason.trim()
  if (!cleanReason) {
    throw new CorrectOpeningCashError('REASON_REQUIRED', 'Reason is required')
  }

  const device = await getMeta(db, 'device')
  if (!device) {
    throw new CorrectOpeningCashError('DEVICE_NOT_PAIRED', 'Device is not paired')
  }

  return withResourceLock({
    tenantId: device.tenant_id,
    deviceId: device.device_id,
    name: `shift:${device.register_id}`,
    fn: async () => {
      const shift = await getOpenShiftForRegister(db, device.register_id)
      if (!shift) {
        throw new CorrectOpeningCashError('SHIFT_NOT_OPEN', 'No open shift on this register')
      }
      if (isOthersShift(shift, input.staffId)) {
        throw new CorrectOpeningCashError('SHIFT_NOT_OWNED', 'Another member owns the open shift')
      }
      if (shift.opening_cash === input.openingCash) {
        throw new CorrectOpeningCashError('UNCHANGED', 'Opening cash is unchanged')
      }

      const [sales, movements, refunds, clock, openShiftCmdId] = await Promise.all([
        listSalesForShift(db, shift.id),
        listCashMovementsForShift(db, shift.id),
        listCreditNoteRefundsForShift(db, shift.id),
        getMeta(db, 'clock'),
        getUnackedOpenShiftCommandId(db, shift),
      ])

      if (sales.length > 0 || movements.length > 0 || refunds.length > 0) {
        throw new CorrectOpeningCashError('HAS_ACTIVITY', 'Shift already has activity')
      }

      const nowMs = (deps.nowMs ?? Date.now)()
      const offsetMs = clock?.offset_ms ?? 0
      const maxSeenMs = clock ? Date.parse(clock.max_seen_time) || 0 : 0
      const correctedAt = new Date(
        trustedNowMs({ nowMs, clockOffsetMs: offsetMs, maxSeenMs }),
      ).toISOString()
      const createdAtDevice = new Date(nowMs).toISOString()
      const newId = deps.newId ?? (() => defaultIdGen.newId())
      const commandId = newId()
      const previous = shift.opening_cash

      const payload = CorrectOpeningCashPayloadV1.parse({
        shift_id: shift.id,
        opening_cash: input.openingCash,
        previous_opening_cash: previous,
        corrected_by: input.staffId,
        approved_by: input.approverId,
        corrected_at: correctedAt,
      })

      const audit = buildAudit({
        action: 'shift.opening_corrected',
        entityType: 'shift',
        entityId: shift.id,
        registerId: device.register_id,
        actorUserId: input.staffId,
        approverUserId: input.approverId,
        reasonText: cleanReason,
        beforeData: { opening_cash: previous },
        afterData: { opening_cash: input.openingCash },
        businessDate: shift.business_date,
        occurredAtIso: correctedAt,
        occurredAtDeviceIso: createdAtDevice,
      })

      let updated: ShiftRecord
      try {
        updated = await commitOpeningCashCorrection(db, {
          shiftId: shift.id,
          registerId: device.register_id,
          openingCash: input.openingCash,
          commandId,
          dependsOnIds: openShiftCmdId ? [openShiftCmdId] : [],
          createdAtDevice,
          payload,
          audit,
        })
      } catch (err) {
        if (err instanceof ShiftCountLockedError) {
          throw new CorrectOpeningCashError('SHIFT_NOT_OPEN', err.message)
        }
        throw err
      }

      kickActiveSync('manual')
      return updated
    },
  })
}
