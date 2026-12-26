import '@tanstack/react-start/server-only'
import { and, eq } from 'drizzle-orm'
import { requireActorPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { AppError } from '~/server/error-classify'
import { withTenant } from '~/server/db'
import { auditInventoryEvent } from './audit'
import { assertActiveSupplier } from './gr-context.repo'
import { goodsReceipt as grTable } from './schema'
import { type GrHeaderCorrectionInput } from './gr.types'
import { normalizeInvoice, lockGr } from './gr-shared'
export {
  type GrLineInput,
  type GrChargeInput,
  type GrDraftInput,
  type GrWarning,
  type GrSaveResult,
  type GrPostResult,
  type GrDetailLine,
  type GrDetail,
  type GrListRow,
  type GrHeaderCorrectionInput,
} from './gr.types'
export {
  saveGrDraft,
} from './gr-draft.service'
export {
  postGr,
} from './gr-post.service'
export {
  getGr,
  listGr,
  listGrPage,
  getGrOutletContext,
} from './gr-read.service'


/** Corrects non-financial header metadata on a POSTED GR (BR-STK-022); audited as `gr.header_corrected`. */
export async function updateGrHeader(
  actor: IdentityAuthActor,
  input: GrHeaderCorrectionInput,
): Promise<{ id: string }> {
  return withTenant(actor.tenantId, async (tx) => {
    const cur = await lockGr(tx, actor.tenantId, input.id)
    if (cur.status !== 'POSTED') {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.grNotPosted')
    }
    requireActorPermission(actor, 'inventory.cost_adjust', { outletId: cur.outletId })
    await assertActiveSupplier(tx, actor.tenantId, input.supplierId)
    const inv = normalizeInvoice(input)
    if ((inv.supplierRef === null) === (inv.noInvoiceReason === null)) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.invoiceRefRequired')
    }

    const before = {
      supplierId: cur.supplierId,
      supplierRef: cur.supplierRef,
      noInvoiceReason: cur.noInvoiceReason,
      supplierInvoiceDate: cur.supplierInvoiceDate,
      note: cur.note,
    }
    const after = {
      supplierId: input.supplierId,
      supplierRef: inv.supplierRef,
      noInvoiceReason: inv.noInvoiceReason,
      supplierInvoiceDate: input.supplierInvoiceDate ?? null,
      note: input.note?.trim() ? input.note.trim() : null,
    }
    if (
      before.supplierId === after.supplierId &&
      before.supplierRef === after.supplierRef &&
      before.noInvoiceReason === after.noInvoiceReason &&
      before.supplierInvoiceDate === after.supplierInvoiceDate &&
      before.note === after.note
    ) {
      return { id: input.id }
    }

    await tx
      .update(grTable)
      .set({
        supplierId: after.supplierId,
        supplierRef: after.supplierRef,
        noInvoiceReason: after.noInvoiceReason,
        supplierInvoiceDate: after.supplierInvoiceDate,
        note: after.note,
        updatedAt: new Date().toISOString(),
      })
      .where(and(eq(grTable.tenantId, actor.tenantId), eq(grTable.id, input.id)))

    await auditInventoryEvent(tx, {
      action: 'gr.header_corrected',
      entityType: 'goods_receipt',
      entityId: input.id,
      entityLabel: cur.docNo,
      outletId: cur.outletId,
      actorUserId: actor.appUserId,
      beforeData: before,
      afterData: after,
    })
    return { id: input.id }
  })
}
