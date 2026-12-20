import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { requireActorPermission, type IdentityAuthActor } from '~/modules/identity/public'
import type { StockDocKind } from '~/lib/contracts/inventory'
import { AppError } from '~/server/error-classify'
import { withTenant } from '~/server/db'
import { auditInventoryEvent } from './audit'

type CancelAction =
  | 'gr.canceled'
  | 'gr_adjustment.canceled'
  | 'purchase_return.canceled'
  | 'stock_adjustment.canceled'
  | 'transfer.canceled'
  | 'stocktake.canceled'
  | 'production_order.canceled'

const CANCEL_CONFIG: Record<
  StockDocKind,
  { table: string; permission: 'inventory.manage' | 'inventory.cost_adjust' | 'inventory.stock_adjust'; action: CancelAction }
> = {
  GR: { table: 'goods_receipt', permission: 'inventory.manage', action: 'gr.canceled' },
  GRA: { table: 'gr_adjustment', permission: 'inventory.cost_adjust', action: 'gr_adjustment.canceled' },
  GRR: { table: 'purchase_return', permission: 'inventory.cost_adjust', action: 'purchase_return.canceled' },
  ADJ: { table: 'stock_adjustment', permission: 'inventory.stock_adjust', action: 'stock_adjustment.canceled' },
  TRANSFER: { table: 'transfer', permission: 'inventory.manage', action: 'transfer.canceled' },
  STOCKTAKE: { table: 'stocktake', permission: 'inventory.manage', action: 'stocktake.canceled' },
  PRODUCTION: { table: 'production_order', permission: 'inventory.manage', action: 'production_order.canceled' },
}

/** Cancels a stock document draft with a required reason (BR-STK-045). Only DRAFT can be canceled. */
export async function cancelStockDocDraft(
  actor: IdentityAuthActor,
  kind: StockDocKind,
  id: string,
  reason: string,
): Promise<{ docNo: string }> {
  const cfg = CANCEL_CONFIG[kind]
  const trimmed = reason.trim()
  if (trimmed.length < 1 || trimmed.length > 200) {
    throw new AppError('VALIDATION_FAILED', 'admin.stock.err.cancelReasonRequired')
  }
  return withTenant(actor.tenantId, async (tx) => {
    // Table names come from the fixed CANCEL_CONFIG map, never from user input.
    const table = sql.identifier(cfg.table)
    const res = await tx.execute<{ id: string; outlet_id: string; status: string; doc_no: string }>(sql`
      SELECT id, outlet_id, status, doc_no FROM ${table}
      WHERE tenant_id = ${actor.tenantId}::uuid AND id = ${id}::uuid
      FOR UPDATE`)
    const head = res.rows[0]
    if (!head) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.docNotFound')
    requireActorPermission(actor, cfg.permission, { outletId: head.outlet_id })
    if (head.status !== 'DRAFT') throw new AppError('VALIDATION_FAILED', 'admin.stock.err.onlyDraftCancelable')
    const nowIso = new Date().toISOString()
    await tx.execute(sql`
      UPDATE ${table}
      SET status = 'CANCELED', cancel_reason = ${trimmed}, canceled_at = ${nowIso}::timestamptz,
          canceled_by = ${actor.appUserId}::uuid, updated_at = ${nowIso}::timestamptz
      WHERE tenant_id = ${actor.tenantId}::uuid AND id = ${id}::uuid`)
    await auditInventoryEvent(tx, {
      action: cfg.action,
      entityType: cfg.table,
      entityId: id,
      entityLabel: head.doc_no,
      outletId: head.outlet_id,
      actorUserId: actor.appUserId,
      reasonText: trimmed,
      afterData: { docNo: head.doc_no, outletId: head.outlet_id, reason: trimmed },
    })
    return { docNo: head.doc_no }
  })
}
