import '@tanstack/react-start/server-only'
import { runtimeIdGenerator as auditIdGen } from '~/lib/runtime-id'
import { appendAuditBatch } from '~/modules/audit/public'
import type { TenantTx } from '~/server/db'

export interface InventoryAuditEvent {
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
    | 'production_bom.changed'
    | 'production_order.posted'
    | 'production_order.canceled'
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
  outletId: string | null
  actorUserId: string
  reasonText?: string | null
  beforeData?: unknown
  afterData?: unknown
}

/** Audits inventory document events (GR, transfer, stocktake). Called last within the transaction. */
export async function auditInventoryEvents(tx: TenantTx, events: readonly InventoryAuditEvent[]): Promise<void> {
  const nowIso = new Date().toISOString()
  await appendAuditBatch(
    tx,
    events.map((e) => ({
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId,
      entityLabel: e.entityLabel ?? null,
      outletId: e.outletId,
      actorUserId: e.actorUserId,
      reasonText: e.reasonText ?? null,
      beforeData: e.beforeData,
      afterData: e.afterData,
      occurredAt: nowIso,
    })),
    { newId: () => auditIdGen.newId(), nowIso: () => nowIso },
  )
}

export async function auditInventoryEvent(tx: TenantTx, event: InventoryAuditEvent): Promise<void> {
  await auditInventoryEvents(tx, [event])
}
