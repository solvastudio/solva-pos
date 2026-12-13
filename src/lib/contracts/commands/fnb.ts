import { z } from 'zod'
import {
  BILL_EVENT_TYPE,
  BILL_SPLIT_MODE,
  DISCOUNT_TYPE,
  OUTLET_TIMEZONE,
  PRICE_SOURCE,
  PRODUCT_TYPE,
} from '../enums'
import {
  zBusinessDate,
  zIso,
  zMoney,
  zMoneyNonNeg,
  zPercent,
  zQtyPositive,
  zSafeNonNegInt,
  zSafePosInt,
  zUuid,
} from '../primitives'

const APP_VERSION_PATTERN = /^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/

export const BillItemModifierInputSchema = z
  .object({
    modifier_id: zUuid,
    name: z.string().min(1).max(60),
    price_delta: zMoney,
    qty: z.number().int().min(1).max(32767).default(1),
  })
  .strict()

export const SaleLineModifierInputSchema = z
  .object({
    modifier_id: zUuid.nullable(),
    name: z.string().min(1).max(60),
    price_delta: zMoney,
    qty: z.number().int().min(1).max(32767).default(1),
  })
  .strict()

export const BillItemDiscountInputSchema = z
  .object({
    type: z.enum(DISCOUNT_TYPE),
    pct: zPercent.nullable().optional(),
    input: zMoneyNonNeg.nullable().optional(),
    approved_by: zUuid.nullable().optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.type === 'PERCENT') {
      if (d.pct === null || d.pct === undefined) {
        ctx.addIssue({ code: 'custom', path: ['pct'], message: 'pct is required for PERCENT discount' })
      }
      if (d.input !== null && d.input !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['input'], message: 'input must be null for PERCENT discount' })
      }
    } else {
      if (d.input === null || d.input === undefined) {
        ctx.addIssue({ code: 'custom', path: ['input'], message: 'input is required for NOMINAL discount' })
      }
      if (d.pct !== null && d.pct !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['pct'], message: 'pct must be null for NOMINAL discount' })
      }
    }
  })

export const BillOpenedPayloadSchema = z
  .object({
    table_id: zUuid,
    bill_ref: z.string().min(1).max(30),
    outlet_timezone: z.enum(OUTLET_TIMEZONE).optional(),
    customer_name: z.string().max(80).nullable().optional(),
    customer_phone: z.string().max(20).nullable().optional(),
  })
  .strict()

const ItemAddedPayloadBaseSchema = z
  .object({
    item_id: zUuid,
    line_no: zSafePosInt,
    sku_id: zUuid,
    uom_id: zUuid,
    sku_code: z.string().min(1).max(64),
    item_name: z.string().min(1).max(200),
    uom_code: z.string().min(1).max(32),
    qty: zQtyPositive,
    conversion_factor: zQtyPositive,
    unit_price: zMoneyNonNeg,
    base_unit_price: zMoneyNonNeg.optional(),
    price_source: z.enum(PRICE_SOURCE),
    is_open_price: z.boolean(),
    taxable: z.boolean(),
    discount: BillItemDiscountInputSchema.nullable().optional(),
    note: z.string().max(200).nullable().optional(),
    modifiers: z.array(BillItemModifierInputSchema).default([]),
  })
  .strict()

type ItemAddedBase = z.infer<typeof ItemAddedPayloadBaseSchema>

function refineItemAdded(item: ItemAddedBase, ctx: z.RefinementCtx): void {
  if (item.price_source === 'OPEN_PRICE' && !item.is_open_price) {
    ctx.addIssue({
      code: 'custom',
      path: ['is_open_price'],
      message: 'is_open_price must be true when price_source is OPEN_PRICE',
    })
  }
}

export const ItemAddedPayloadSchema = ItemAddedPayloadBaseSchema.superRefine(refineItemAdded)

/** ITEM_ADDED v2: product type / track_stock snapshot taken when the item is added (BR-CAT-044). */
export const ItemAddedPayloadV2Schema = ItemAddedPayloadBaseSchema.extend({
  product_type: z.enum(PRODUCT_TYPE).nullable(),
  track_stock: z.boolean().nullable(),
})
  .strict()
  .superRefine((item, ctx) => {
    refineItemAdded(item, ctx)
    if ((item.product_type === null) !== (item.track_stock === null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['track_stock'],
        message: 'product_type and track_stock must both be null or both be set',
      })
    }
  })

/**
 * Parses an ITEM_ADDED payload of either contract version. Historical v1 payloads (no snapshot keys)
 * are returned with null snapshot fields (BR-CAT-044).
 */
export function parseItemAddedPayload(payload: unknown): ItemAddedPayloadV2 {
  if (payload !== null && typeof payload === 'object' && 'product_type' in payload) {
    return ItemAddedPayloadV2Schema.parse(payload)
  }
  return { ...ItemAddedPayloadSchema.parse(payload), product_type: null, track_stock: null }
}

export const ItemVoidedPayloadSchema = z
  .object({
    item_id: zUuid,
  })
  .strict()

export const ItemQtyChangedPayloadSchema = z
  .object({
    item_id: zUuid,
    qty: zQtyPositive,
  })
  .strict()

export const ModifierSetPayloadSchema = z
  .object({
    item_id: zUuid,
    modifiers: z.array(BillItemModifierInputSchema),
    unit_price: zMoneyNonNeg,
    base_unit_price: zMoneyNonNeg.optional(),
  })
  .strict()

export const CustomerSetPayloadSchema = z
  .object({
    name: z.string().max(80).nullable().optional(),
    phone: z.string().max(20).nullable().optional(),
  })
  .strict()

export const TableSetPayloadSchema = z
  .object({
    table_id: zUuid,
  })
  .strict()

export const DiscountSetPayloadSchema = z
  .object({
    item_id: zUuid.nullable().optional(),
    type: z.enum(DISCOUNT_TYPE).nullable(),
    pct: zPercent.nullable().optional(),
    input: zMoneyNonNeg.nullable().optional(),
    approved_by: zUuid.nullable().optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.type === null) {
      if (d.pct !== null && d.pct !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['pct'], message: 'pct must be null when type is null' })
      }
      if (d.input !== null && d.input !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['input'], message: 'input must be null when type is null' })
      }
    } else if (d.type === 'PERCENT') {
      if (d.pct === null || d.pct === undefined) {
        ctx.addIssue({ code: 'custom', path: ['pct'], message: 'pct is required for PERCENT discount' })
      }
      if (d.input !== null && d.input !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['input'], message: 'input must be null for PERCENT discount' })
      }
    } else {
      if (d.input === null || d.input === undefined) {
        ctx.addIssue({ code: 'custom', path: ['input'], message: 'input is required for NOMINAL discount' })
      }
      if (d.pct !== null && d.pct !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['pct'], message: 'pct must be null for NOMINAL discount' })
      }
    }
  })

export const BillCanceledPayloadSchema = z.object({}).strict()
export const PrebillPrintedPayloadSchema = z.object({}).strict()
export const BillHandedOverPayloadSchema = z
  .object({
    target_register_id: zUuid.optional(),
  })
  .strict()
export const BillAcceptedPayloadSchema = z
  .object({
    handover_event_id: zUuid.optional(),
  })
  .strict()
export const BillHandoverCanceledPayloadSchema = z
  .object({
    handover_event_id: zUuid.optional(),
  })
  .strict()

export const BillSplitChildItemSpecSchema = z
  .object({
    item_id: zUuid,
    source_bill_item_id: zUuid,
    line_no: zSafePosInt,
    qty: zQtyPositive,
  })
  .strict()

export const BillSplitChildSpecSchema = z
  .object({
    child_bill_id: zUuid,
    child_event_id: zUuid.optional(),
    child_device_seq: zSafePosInt.optional(),
    child_bill_ref: z.string().min(1).max(30),
    table_id: zUuid.optional(),
    share_index: zSafePosInt.nullable().optional(),
    share_count: zSafePosInt.nullable().optional(),
    customer_name: z.string().max(80).nullable().optional(),
    customer_phone: z.string().max(20).nullable().optional(),
    items: z.array(BillSplitChildItemSpecSchema).default([]),
    discount: BillItemDiscountInputSchema.nullable().optional(),
  })
  .strict()

export const BillSplitPayloadSchema = z
  .object({
    split_mode: z.enum(BILL_SPLIT_MODE),
    children: z.array(BillSplitChildSpecSchema).min(2).max(12),
  })
  .strict()
  .superRefine((p, ctx) => {
    const childIds = new Set<string>()
    const childRefs = new Set<string>()
    const itemSplitSourceIds = new Set<string>()
    for (let i = 0; i < p.children.length; i += 1) {
      const c = p.children[i]!
      if (childIds.has(c.child_bill_id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['children', i, 'child_bill_id'],
          message: 'Duplicate child_bill_id in BILL_SPLIT',
        })
      }
      childIds.add(c.child_bill_id)

      if (childRefs.has(c.child_bill_ref)) {
        ctx.addIssue({
          code: 'custom',
          path: ['children', i, 'child_bill_ref'],
          message: 'Duplicate child_bill_ref in BILL_SPLIT',
        })
      }
      childRefs.add(c.child_bill_ref)

      if (p.split_mode === 'EQUAL') {
        if (c.share_index !== i + 1 || c.share_count !== p.children.length) {
          ctx.addIssue({
            code: 'custom',
            path: ['children', i, 'share_index'],
            message: 'EQUAL split requires share_index = index + 1 and share_count = children.length',
          })
        }
        if (c.items.length > 0) {
          ctx.addIssue({
            code: 'custom',
            path: ['children', i, 'items'],
            message: 'EQUAL split children cannot contain item partitions',
          })
        }
      } else {
        if (c.share_index !== null && c.share_index !== undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['children', i, 'share_index'],
            message: 'Non-EQUAL split must leave share_index null',
          })
        }
        if (c.share_count !== null && c.share_count !== undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['children', i, 'share_count'],
            message: 'Non-EQUAL split must leave share_count null',
          })
        }
        if (c.items.length === 0) {
          ctx.addIssue({
            code: 'custom',
            path: ['children', i, 'items'],
            message: 'ITEM/QTY split child must contain at least one item',
          })
        }
        const seenChildSrc = new Set<string>()
        for (let j = 0; j < c.items.length; j += 1) {
          const it = c.items[j]!
          if (seenChildSrc.has(it.source_bill_item_id)) {
            ctx.addIssue({
              code: 'custom',
              path: ['children', i, 'items', j, 'source_bill_item_id'],
              message: 'Duplicate source_bill_item_id inside same child',
            })
          }
          seenChildSrc.add(it.source_bill_item_id)
          if (p.split_mode === 'ITEM') {
            if (itemSplitSourceIds.has(it.source_bill_item_id)) {
              ctx.addIssue({
                code: 'custom',
                path: ['children', i, 'items', j, 'source_bill_item_id'],
                message: 'ITEM split cannot move same source_bill_item_id to multiple children',
              })
            }
            itemSplitSourceIds.add(it.source_bill_item_id)
          }
        }
      }
    }
  })

export const BillMergedPayloadSchema = z
  .object({
    source_bill_ids: z.array(zUuid).min(1).max(10),
    source_event_ids: z.record(zUuid, zUuid).optional(),
    source_device_seqs: z.record(zUuid, zSafePosInt).optional(),
    moved_item_targets: z.record(zUuid, zUuid).optional(),
  })
  .strict()
  .superRefine((p, ctx) => {
    const seen = new Set<string>()
    for (let i = 0; i < p.source_bill_ids.length; i += 1) {
      const id = p.source_bill_ids[i]!
      if (seen.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['source_bill_ids', i],
          message: 'Duplicate source_bill_id in BILL_MERGED',
        })
      }
      seen.add(id)
    }
  })

export const BILL_EVENT_PAYLOAD_SCHEMAS = {
  BILL_OPENED: BillOpenedPayloadSchema,
  ITEM_ADDED: ItemAddedPayloadSchema,
  ITEM_VOIDED: ItemVoidedPayloadSchema,
  ITEM_QTY_CHANGED: ItemQtyChangedPayloadSchema,
  MODIFIER_SET: ModifierSetPayloadSchema,
  CUSTOMER_SET: CustomerSetPayloadSchema,
  TABLE_SET: TableSetPayloadSchema,
  DISCOUNT_SET: DiscountSetPayloadSchema,
  BILL_CANCELED: BillCanceledPayloadSchema,
  PREBILL_PRINTED: PrebillPrintedPayloadSchema,
  BILL_HANDED_OVER: BillHandedOverPayloadSchema,
  BILL_ACCEPTED: BillAcceptedPayloadSchema,
  BILL_HANDOVER_CANCELED: BillHandoverCanceledPayloadSchema,
  BILL_SPLIT: BillSplitPayloadSchema,
  BILL_MERGED: BillMergedPayloadSchema,
} as const

export const BILL_EVENT_PAYLOAD_SCHEMAS_V2 = {
  ...BILL_EVENT_PAYLOAD_SCHEMAS,
  ITEM_ADDED: ItemAddedPayloadV2Schema,
} as const

const BillEventEnvelopeBaseSchema = z
  .object({
    id: zUuid,
    bill_id: zUuid,
    bill_seq: zSafePosInt,
    device_id: zUuid,
    register_id: zUuid,
    device_seq: zSafePosInt,
    staff_id: zUuid,
    event_type: z.enum(BILL_EVENT_TYPE),
    payload: z.record(z.string(), z.unknown()),
    reason_code: z.string().min(1).max(40).nullable().optional(),
    reason_text: z.string().min(1).max(200).nullable().optional(),
    origin_bill_id: zUuid.nullable().optional(),
    origin_event_ids: z.array(zUuid).nullable().optional(),
    target_register_id: zUuid.nullable().optional(),
    handover_event_id: zUuid.nullable().optional(),
    created_at_device: zIso,
    clock_offset_ms: zMoney,
    occurred_at: zIso,
    business_date: zBusinessDate,
    schema_version: zSafePosInt,
    app_version: z.string().max(30).regex(APP_VERSION_PATTERN).nullable().optional(),
  })
  .strict()

function makeBillEventEnvelopeSchema(
  payloadSchemas: Record<(typeof BILL_EVENT_TYPE)[number], z.ZodType>,
) {
  return BillEventEnvelopeBaseSchema.superRefine((evt, ctx) => {
    const schema = payloadSchemas[evt.event_type]
    const parsed = schema.safeParse(evt.payload)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({
          code: 'custom',
          path: ['payload', ...issue.path],
          message: issue.message,
        })
      }
    }

    if (evt.event_type === 'ITEM_VOIDED' && (!evt.reason_text || evt.reason_text.trim().length === 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason_text'],
        message: 'reason_text is required for ITEM_VOIDED',
      })
    }

    if (evt.event_type === 'BILL_HANDED_OVER') {
      const targetId = evt.target_register_id ?? (evt.payload.target_register_id as string | undefined)
      if (!targetId) {
        ctx.addIssue({
          code: 'custom',
          path: ['target_register_id'],
          message: 'target_register_id is required for BILL_HANDED_OVER',
        })
      }
    }

    if (evt.event_type === 'BILL_ACCEPTED' || evt.event_type === 'BILL_HANDOVER_CANCELED') {
      const hoId = evt.handover_event_id ?? (evt.payload.handover_event_id as string | undefined)
      if (!hoId) {
        ctx.addIssue({
          code: 'custom',
          path: ['handover_event_id'],
          message: `handover_event_id is required for ${evt.event_type}`,
        })
      }
    }
  })
}

export const BillEventEnvelopeV1Schema = makeBillEventEnvelopeSchema(BILL_EVENT_PAYLOAD_SCHEMAS)
export const BillEventEnvelopeV2Schema = makeBillEventEnvelopeSchema(BILL_EVENT_PAYLOAD_SCHEMAS_V2)

function refineAppendBillEvents(
  batch: { bill_id: string; events: Array<{ bill_id: string; bill_seq: number }> },
  ctx: z.RefinementCtx,
): void {
  for (let i = 0; i < batch.events.length; i += 1) {
    const evt = batch.events[i]!
    if (evt.bill_id !== batch.bill_id) {
      ctx.addIssue({
        code: 'custom',
        path: ['events', i, 'bill_id'],
        message: 'Event bill_id must match batch bill_id',
      })
    }
    if (i > 0 && evt.bill_seq <= batch.events[i - 1]!.bill_seq) {
      ctx.addIssue({
        code: 'custom',
        path: ['events', i, 'bill_seq'],
        message: 'Batch events must be strictly sorted by bill_seq ascending',
      })
    }
  }
}

export const AppendBillEventsPayloadV1 = z
  .object({
    bill_id: zUuid,
    events: z.array(BillEventEnvelopeV1Schema).min(1).max(100),
  })
  .strict()
  .superRefine(refineAppendBillEvents)

export const AppendBillEventsPayloadV2 = z
  .object({
    bill_id: zUuid,
    events: z.array(BillEventEnvelopeV2Schema).min(1).max(100),
  })
  .strict()
  .superRefine(refineAppendBillEvents)

const OnlineHandoverBase = {
  event_id: zUuid,
  bill_id: zUuid,
  device_seq: zSafePosInt,
  staff_id: zUuid,
  client_last_event_seq: zSafeNonNegInt,
  created_at_device: zIso,
  clock_offset_ms: zMoney,
  schema_version: zSafePosInt,
  app_version: z.string().max(30).regex(APP_VERSION_PATTERN).nullable().optional(),
} as const

export const HandOverBillPayloadV1 = z
  .object({
    ...OnlineHandoverBase,
    target_register_id: zUuid,
  })
  .strict()

export const AcceptBillPayloadV1 = z
  .object({
    ...OnlineHandoverBase,
  })
  .strict()

export const CancelBillHandoverPayloadV1 = z
  .object({
    ...OnlineHandoverBase,
  })
  .strict()

export type BillItemModifierInput = z.infer<typeof BillItemModifierInputSchema>
export type SaleLineModifierInput = z.infer<typeof SaleLineModifierInputSchema>
export type BillItemDiscountInput = z.infer<typeof BillItemDiscountInputSchema>
export type BillOpenedPayload = z.infer<typeof BillOpenedPayloadSchema>
export type ItemAddedPayload = z.infer<typeof ItemAddedPayloadSchema>
export type ItemAddedPayloadV2 = z.infer<typeof ItemAddedPayloadV2Schema>
export type ItemVoidedPayload = z.infer<typeof ItemVoidedPayloadSchema>
export type ItemQtyChangedPayload = z.infer<typeof ItemQtyChangedPayloadSchema>
export type ModifierSetPayload = z.infer<typeof ModifierSetPayloadSchema>
export type CustomerSetPayload = z.infer<typeof CustomerSetPayloadSchema>
export type TableSetPayload = z.infer<typeof TableSetPayloadSchema>
export type DiscountSetPayload = z.infer<typeof DiscountSetPayloadSchema>
export type BillSplitChildItemSpec = z.infer<typeof BillSplitChildItemSpecSchema>
export type BillSplitChildSpec = z.infer<typeof BillSplitChildSpecSchema>
export type BillSplitPayload = z.infer<typeof BillSplitPayloadSchema>
export type BillMergedPayload = z.infer<typeof BillMergedPayloadSchema>
export type BillEventEnvelopeV1 = z.infer<typeof BillEventEnvelopeV1Schema>
export type BillEventEnvelopeV2 = z.infer<typeof BillEventEnvelopeV2Schema>
export type AppendBillEventsPayloadV1 = z.infer<typeof AppendBillEventsPayloadV1>
export type AppendBillEventsPayloadV2 = z.infer<typeof AppendBillEventsPayloadV2>
export type HandOverBillPayloadV1 = z.infer<typeof HandOverBillPayloadV1>
export type AcceptBillPayloadV1 = z.infer<typeof AcceptBillPayloadV1>
export type CancelBillHandoverPayloadV1 = z.infer<typeof CancelBillHandoverPayloadV1>
