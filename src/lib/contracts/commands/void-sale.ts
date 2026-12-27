import { z } from 'zod'
import { zIso, zUuid } from '../primitives'

export const VoidSalePayloadV1 = z
  .object({
    sale_id: zUuid,
    voided_at: zIso,
    voided_by: zUuid,
    void_approved_by: zUuid,
    reason_code: z.string().min(1).max(40),
    reason_text: z.string().trim().min(1).max(500),
  })
  .strict()

export type VoidSalePayloadV1 = z.infer<typeof VoidSalePayloadV1>
