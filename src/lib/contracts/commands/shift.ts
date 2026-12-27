import { z } from 'zod'
import { CASH_MOVEMENT_DIRECTION, OUTLET_TIMEZONE } from '../enums'
import { zBusinessDate, zIso, zMoney, zMoneyNonNeg, zMoneyPositive, zUuid } from '../primitives'

export const OpenShiftBodyV1Schema = z
  .object({
    id: zUuid,
    created_by: zUuid,
    created_at_device: zIso,
    clock_offset_ms: zMoney,
    occurred_at: zIso,
    business_date: zBusinessDate,
    outlet_timezone: z.enum(OUTLET_TIMEZONE).optional(),
    opening_cash: zMoneyNonNeg,
  })
  .strict()

export const OpenShiftPayloadV1 = z
  .object({
    shift: OpenShiftBodyV1Schema,
  })
  .strict()

export const CashMovementBodyV1Schema = z
  .object({
    id: zUuid,
    shift_id: zUuid,
    created_by: zUuid,
    created_at_device: zIso,
    clock_offset_ms: zMoney,
    occurred_at: zIso,
    business_date: zBusinessDate,
    direction: z.enum(CASH_MOVEMENT_DIRECTION),
    amount: zMoneyPositive,
    reason_code: z.string().min(1).max(40),
    reason_text: z.string().trim().min(1).max(500),
  })
  .strict()

export const RecordCashMovementPayloadV1 = z
  .object({
    movement: CashMovementBodyV1Schema,
  })
  .strict()

export const CloseShiftPayloadV1 = z
  .object({
    shift_id: zUuid,
    counted_cash: zMoneyNonNeg,
    count_submitted_at: zIso,
    closed_at: zIso,
    closed_at_device: zIso,
    expected_cash_device: zMoney,
    variance_device: zMoney,
    close_note: z.string().max(300).nullable(),
    closed_by: zUuid.optional(),
  })
  .strict()

export const CorrectOpeningCashPayloadV1 = z
  .object({
    shift_id: zUuid,
    opening_cash: zMoneyNonNeg,
    previous_opening_cash: zMoneyNonNeg,
    corrected_by: zUuid,
    approved_by: zUuid,
    corrected_at: zIso,
  })
  .strict()

export type CorrectOpeningCashPayloadV1 = z.infer<typeof CorrectOpeningCashPayloadV1>

export type OpenShiftPayloadV1 = z.infer<typeof OpenShiftPayloadV1>
export type RecordCashMovementPayloadV1 = z.infer<typeof RecordCashMovementPayloadV1>
export type CloseShiftPayloadV1 = z.infer<typeof CloseShiftPayloadV1>
