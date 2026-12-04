import { z } from 'zod'
import { zSafePosInt } from '../primitives'

/** One unknown barcode and how many times it was scanned since the last report (BR-CAT-031). */
export const UnknownBarcodeEntryV1 = z
  .object({
    barcode: z.string().min(1).max(64),
    count: zSafePosInt,
  })
  .strict()

export const ReportUnknownBarcodesPayloadV1 = z
  .object({
    entries: z.array(UnknownBarcodeEntryV1).min(1).max(200),
  })
  .strict()

export type ReportUnknownBarcodesPayloadV1 = z.infer<typeof ReportUnknownBarcodesPayloadV1>
