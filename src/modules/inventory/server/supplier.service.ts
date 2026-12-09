import '@tanstack/react-start/server-only'
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm'
import { isUuid } from '~/lib/kernel'
import { runtimeIdGenerator as idGen } from '~/lib/runtime-id'
import { appendAudit, buildEntityChangeEntry } from '~/modules/audit/public'
import {
  requireActorAnyPermission,
  requireActorPermission,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { AppError } from '~/server/error-classify'
import { withTenant, type TenantTx } from '~/server/db'
import { SUPPLIER_AUDIT_SPEC, type SupplierAuditRow } from './audit-specs'
import { supplier as supplierTable } from './schema'

/**
 * Suppliers (simple CRUD). `name ≤ 120`, unique regardless of case among active rows;
 * `contact ≤ 200`. Delete = soft-delete: old GRs still point to this row, so the FK stays valid.
 */

export interface SupplierRow {
  readonly id: string
  readonly name: string
  readonly contact: string | null
  readonly active: boolean
  readonly isSystem: boolean
  readonly isPkp: boolean
}

export interface SupplierInput {
  readonly id?: string
  readonly name: string
  readonly contact?: string | null
  readonly isPkp?: boolean
}

function normalize(input: SupplierInput): { name: string; contact: string | null } {
  const name = input.name.trim()
  if (name.length === 0 || name.length > 120) {
    throw new AppError('VALIDATION_FAILED', 'admin.stock.err.supplierNameRequired')
  }
  const contact = input.contact?.trim() ? input.contact.trim() : null
  if (contact && contact.length > 200) {
    throw new AppError('VALIDATION_FAILED', 'admin.stock.err.supplierContactMax')
  }
  return { name, contact }
}

/** Default name of the system supplier (stored data, not UI text; renamable by the user). */
export const SYSTEM_SUPPLIER_NAME = 'Umum'

/**
 * Returns the id of the tenant's system supplier "Umum" (BR-STK-021), creating it on first use.
 * If an active supplier named "Umum" (any case) already exists, it becomes the system supplier.
 */
export async function ensureSystemSupplier(tx: TenantTx, tenantId: string): Promise<string> {
  const existing = await tx.execute<{ id: string }>(sql`
    SELECT id FROM supplier WHERE tenant_id = ${tenantId}::uuid AND is_system LIMIT 1`)
  if (existing.rows[0]) return existing.rows[0].id

  const adopted = await tx.execute<{ id: string }>(sql`
    UPDATE supplier SET is_system = true, is_pkp = false
    WHERE tenant_id = ${tenantId}::uuid AND deleted_at IS NULL
      AND lower(name) = lower(${SYSTEM_SUPPLIER_NAME})
    RETURNING id`)
  if (adopted.rows[0]) return adopted.rows[0].id

  const inserted = await tx.execute<{ id: string }>(sql`
    INSERT INTO supplier (id, tenant_id, name, is_system)
    VALUES (${idGen.newId()}::uuid, ${tenantId}::uuid, ${SYSTEM_SUPPLIER_NAME}, true)
    ON CONFLICT DO NOTHING
    RETURNING id`)
  if (inserted.rows[0]) return inserted.rows[0].id

  // Lost a race with a concurrent request: read the row the other transaction created.
  const again = await tx.execute<{ id: string }>(sql`
    SELECT id FROM supplier WHERE tenant_id = ${tenantId}::uuid AND is_system LIMIT 1`)
  if (!again.rows[0]) throw new AppError('INTERNAL_ERROR', 'admin.stock.err.supplierInvalid')
  return again.rows[0].id
}

export async function listSuppliers(actor: IdentityAuthActor, opts: { includeInactive?: boolean } = {}): Promise<SupplierRow[]> {
  requireActorAnyPermission(actor, ['inventory.manage', 'supplier.manage', 'inventory.cost_adjust'])
  return withTenant(actor.tenantId, async (tx) => {
    await ensureSystemSupplier(tx, actor.tenantId)
    const rows = await tx
      .select({
        id: supplierTable.id,
        name: supplierTable.name,
        contact: supplierTable.contact,
        deletedAt: supplierTable.deletedAt,
        isSystem: supplierTable.isSystem,
        isPkp: supplierTable.isPkp,
      })
      .from(supplierTable)
      .where(
        and(
          eq(supplierTable.tenantId, actor.tenantId),
          opts.includeInactive ? sql`true` : isNull(supplierTable.deletedAt),
        ),
      )
      .orderBy(desc(supplierTable.isSystem), asc(supplierTable.name), asc(supplierTable.id))
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      contact: r.contact,
      active: r.deletedAt === null,
      isSystem: r.isSystem,
      isPkp: r.isPkp,
    }))
  })
}

async function loadSupplierAuditRow(
  tx: TenantTx,
  tenantId: string,
  id: string,
): Promise<(SupplierAuditRow & { readonly isSystem: boolean }) | null> {
  const rows = await tx
    .select({
      id: supplierTable.id,
      name: supplierTable.name,
      contact: supplierTable.contact,
      deletedAt: supplierTable.deletedAt,
      isPkp: supplierTable.isPkp,
      isSystem: supplierTable.isSystem,
    })
    .from(supplierTable)
    .where(and(eq(supplierTable.tenantId, tenantId), eq(supplierTable.id, id)))
    .limit(1)
  const r = rows[0]
  return r
    ? { id: r.id, name: r.name, contact: r.contact, active: r.deletedAt === null, isPkp: r.isPkp, isSystem: r.isSystem }
    : null
}

export async function saveSupplier(actor: IdentityAuthActor, input: SupplierInput): Promise<{ id: string }> {
  requireActorPermission(actor, 'supplier.manage')
  const data = normalize(input)
  if (input.id !== undefined && !isUuid(input.id)) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.supplierInvalid')
  return withTenant(actor.tenantId, async (tx) => {
    // Unique lower(name) among active rows (matches the partial index uq_supplier__tenant_name).
    const dup = await tx.execute<{ id: string }>(sql`
      SELECT id FROM supplier
      WHERE tenant_id = ${actor.tenantId}::uuid AND deleted_at IS NULL
        AND lower(name) = lower(${data.name})
        AND (${input.id ?? null}::uuid IS NULL OR id <> ${input.id ?? null}::uuid)
      LIMIT 1`)
    if (dup.rows.length > 0) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.supplierNameTaken')

    const now = new Date().toISOString()
    if (input.id) {
      const before = await loadSupplierAuditRow(tx, actor.tenantId, input.id)
      if (before?.isSystem && input.isPkp === true) {
        throw new AppError('VALIDATION_FAILED', 'admin.stock.supplierSystemNotPkp')
      }
      const res = await tx
        .update(supplierTable)
        .set({
          name: data.name,
          contact: data.contact,
          ...(input.isPkp !== undefined ? { isPkp: input.isPkp } : {}),
          updatedAt: now,
          updatedBy: actor.appUserId,
        })
        .where(and(eq(supplierTable.tenantId, actor.tenantId), eq(supplierTable.id, input.id), isNull(supplierTable.deletedAt)))
        .returning({ id: supplierTable.id })
      if (res.length === 0) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.supplierNotFound')
      const after = await loadSupplierAuditRow(tx, actor.tenantId, input.id)
      if (before && after) {
        const { isSystem: _b, ...beforeRow } = before
        const { isSystem: _a, ...afterRow } = after
        const entry = buildEntityChangeEntry(SUPPLIER_AUDIT_SPEC, {
          verb: 'updated',
          before: beforeRow,
          after: afterRow,
          actorUserId: actor.appUserId,
          occurredAt: now,
        })
        if (entry) await appendAudit(tx, entry, { newId: () => idGen.newId(), nowIso: () => now })
      }
      return { id: input.id }
    }
    const id = idGen.newId()
    await tx.insert(supplierTable).values({
      id,
      tenantId: actor.tenantId,
      name: data.name,
      contact: data.contact,
      isPkp: input.isPkp ?? false,
      createdBy: actor.appUserId,
      updatedBy: actor.appUserId,
    })
    const after = await loadSupplierAuditRow(tx, actor.tenantId, id)
    if (after) {
      const { isSystem: _a, ...afterRow } = after
      const entry = buildEntityChangeEntry(SUPPLIER_AUDIT_SPEC, {
        verb: 'created',
        before: null,
        after: afterRow,
        actorUserId: actor.appUserId,
        occurredAt: now,
      })
      if (entry) await appendAudit(tx, entry, { newId: () => idGen.newId(), nowIso: () => now })
    }
    return { id }
  })
}

export async function deleteSupplier(actor: IdentityAuthActor, id: string): Promise<void> {
  requireActorPermission(actor, 'supplier.manage')
  if (!isUuid(id)) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.supplierInvalid')
  return withTenant(actor.tenantId, async (tx) => {
    const cur = await tx
      .select({ isSystem: supplierTable.isSystem })
      .from(supplierTable)
      .where(and(eq(supplierTable.tenantId, actor.tenantId), eq(supplierTable.id, id)))
      .limit(1)
    if (cur[0]?.isSystem) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.supplierSystemLocked')
    }
    const before = await loadSupplierAuditRow(tx, actor.tenantId, id)
    const now = new Date().toISOString()
    const res = await tx
      .update(supplierTable)
      .set({ deletedAt: now, updatedBy: actor.appUserId })
      .where(and(eq(supplierTable.tenantId, actor.tenantId), eq(supplierTable.id, id), isNull(supplierTable.deletedAt)))
      .returning({ id: supplierTable.id })
    if (res.length === 0) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.supplierNotFound')
    if (before) {
      const { isSystem: _b, ...beforeRow } = before
      const entry = buildEntityChangeEntry(SUPPLIER_AUDIT_SPEC, {
        verb: 'deleted',
        before: beforeRow,
        after: null,
        actorUserId: actor.appUserId,
        occurredAt: now,
      })
      if (entry) await appendAudit(tx, entry, { newId: () => idGen.newId(), nowIso: () => now })
    }
  })
}
