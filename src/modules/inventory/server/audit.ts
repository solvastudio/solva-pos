import '@tanstack/react-start/server-only'
import { runtimeIdGenerator as auditIdGen } from '~/lib/runtime-id'
import { appendAudit } from '~/modules/audit/public'
import type { TenantTx } from '~/server/db'

/** Audits an inventory document event (GR, transfer, stocktake). Called last within the transaction. */
export async function auditInventoryEvent(
  tx: TenantTx,
  input: {
    action:
      | 'gr.posted'
      | 'gr.header_corrected'
      | 'gr.canceled'
      | 'gr_adjustment.posted'
      | 'gr_adjustment.canceled'
      | 'purchase_return.posted'
      | 'purchase_return.canceled'
      | 'stock_adjustment.posted'
      | 'stock_adjustment.canceled'
      | 'transfer.sent'
      | 'transfer.received'
      | 'transfer.canceled'
      | 'stocktake.posted'
      | 'stocktake.canceled'
      | 'opening_balance.posted'
      | 'cost_fill.posted'
      | 'cost_fill.corrected'
      | 'outlet.changed'
    entityType: string
    entityId: string
    entityLabel?: string | null
    outletId: string
    actorUserId: string
    reasonText?: string | null
    beforeData?: unknown
    afterData?: unknown
  },
): Promise<void> {
  const nowIso = new Date().toISOString()
  await appendAudit(
    tx,
    {
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      entityLabel: input.entityLabel ?? null,
      outletId: input.outletId,
      actorUserId: input.actorUserId,
      reasonText: input.reasonText ?? null,
      beforeData: input.beforeData,
      afterData: input.afterData,
      occurredAt: nowIso,
    },
    { newId: () => auditIdGen.newId(), nowIso: () => nowIso },
  )
}
