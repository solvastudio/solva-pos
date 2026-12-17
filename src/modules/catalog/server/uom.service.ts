import '@tanstack/react-start/server-only'
import { z } from 'zod'
import { appendAudit, appendAuditBatch, buildEntityChangeEntry } from '~/modules/audit/public'
import { writeMaster } from '~/modules/sync/public'
import { withTenant, withTenantReadOnly } from '~/server/db'
import { AppError, isPgUniqueViolation } from '~/server/error-classify'
import { createUomSchema, updateUomSchema, type CreateUomInput, type UpdateUomInput } from '../shared'
import { auditDepsFrom } from './audit-rows'
import { UOM_AUDIT_SPEC } from './audit-specs'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogPermission,
  requireCatalogView,
  type CatalogActor,
  type CatalogServiceDeps,
} from './auth'
import {
  findUomById,
  insertUomRow,
  isUomReferencedByActiveProductOrSkuUom,
  listUoms as listUomRows,
  tombstoneUomRow,
  updateUomRow,
  type UomRow,
} from './uom.repo'

const uuidSchema = z.string().uuid()

/** Units a new tenant starts with, so a first CSV import does not fail on a missing unit (BR-UOM-007). */
export const DEFAULT_UOMS: ReadonlyArray<{ code: string; allowFraction: boolean }> = [
  { code: 'pcs', allowFraction: false },
  { code: 'pak', allowFraction: false },
  { code: 'dus', allowFraction: false },
  { code: 'kg', allowFraction: true },
  { code: 'gram', allowFraction: true },
  { code: 'liter', allowFraction: true },
  { code: 'ml', allowFraction: true },
  { code: 'porsi', allowFraction: false },
]

/**
 * Adds the default units the tenant does not have yet and returns their codes.
 * System action (platform API or operator script), so there is no actor permission check.
 */
export async function seedDefaultUoms(
  tenantId: string,
  channel: 'PLATFORM' | 'SYSTEM',
  deps?: CatalogServiceDeps,
): Promise<string[]> {
  const nowIso = nowIsoFrom(deps)
  return withTenant(tenantId, async (tx) => {
    const existing = new Set((await listUomRows(tx, tenantId)).map((u) => u.code.toLowerCase()))
    const missing = DEFAULT_UOMS.filter((u) => !existing.has(u.code))
    // No write at all when nothing is missing, so the tenant sync version stays put.
    if (missing.length === 0) return []

    const { result } = await writeMaster(tx, { actorUserId: null }, async (w) => {
      const rows: UomRow[] = []
      for (const u of missing) {
        rows.push(
          await insertUomRow(tx, w, {
            id: newIdFrom(deps),
            code: u.code,
            name: u.code,
            allowFraction: u.allowFraction,
            nowIso,
          }),
        )
      }
      return rows
    })
    const entries = result.flatMap(
      (row) =>
        buildEntityChangeEntry(UOM_AUDIT_SPEC, {
          verb: 'created',
          before: null,
          after: row,
          actorUserId: null,
          occurredAt: nowIso,
          channel,
        }) ?? [],
    )
    await appendAuditBatch(tx, entries, auditDepsFrom(deps, nowIso))
    return result.map((row) => row.code)
  })
}

export async function listUoms(actor: CatalogActor): Promise<UomRow[]> {
  requireCatalogView(actor)
  return withTenantReadOnly(actor.tenantId, (tx) => listUomRows(tx, actor.tenantId))
}

export async function createUom(
  actor: CatalogActor,
  rawInput: CreateUomInput,
  deps?: CatalogServiceDeps,
): Promise<UomRow> {
  requireCatalogPermission(actor)
  const parsedRes = createUomSchema.safeParse(rawInput)
  if (!parsedRes.success) {
    throw new AppError('VALIDATION_FAILED', parsedRes.error.issues[0]?.message ?? 'Invalid UOM input')
  }
  const parsed = parsedRes.data
  const id = newIdFrom(deps)
  const nowIso = nowIsoFrom(deps)

  try {
    return await withTenant(actor.tenantId, async (tx) => {
      const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, (w) =>
        insertUomRow(tx, w, {
          id,
          code: parsed.code,
          name: parsed.name || parsed.code,
          allowFraction: parsed.allowFraction,
          nowIso,
        }),
      )
      const entry = buildEntityChangeEntry(UOM_AUDIT_SPEC, {
        verb: 'created',
        before: null,
        after: result,
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
      })
      if (entry) await appendAudit(tx, entry, auditDepsFrom(deps, nowIso))
      return result
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.uomCodeTaken')
    }
    throw err
  }
}

export async function updateUom(
  actor: CatalogActor,
  rawInput: UpdateUomInput,
  deps?: CatalogServiceDeps,
): Promise<UomRow> {
  requireCatalogPermission(actor)
  const parsedRes = updateUomSchema.safeParse(rawInput)
  if (!parsedRes.success) {
    throw new AppError('VALIDATION_FAILED', parsedRes.error.issues[0]?.message ?? 'Invalid UOM input')
  }
  const parsed = parsedRes.data
  const nowIso = nowIsoFrom(deps)

  try {
    return await withTenant(actor.tenantId, async (tx) => {
      const existing = await findUomById(tx, actor.tenantId, parsed.id)
      if (!existing) {
        throw new AppError('VALIDATION_FAILED', 'UOM not found')
      }

      const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
        const updated = await updateUomRow(tx, w, {
          id: parsed.id,
          ...(parsed.code !== undefined ? { code: parsed.code } : {}),
          ...(parsed.name !== undefined ? { name: parsed.name || (parsed.code ?? existing.code) } : {}),
          ...(parsed.allowFraction !== undefined ? { allowFraction: parsed.allowFraction } : {}),
          nowIso,
        })
        if (!updated) {
          throw new AppError('VALIDATION_FAILED', 'UOM not found')
        }
        return updated
      })
      const entry = buildEntityChangeEntry(UOM_AUDIT_SPEC, {
        verb: 'updated',
        before: existing,
        after: result,
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
      })
      if (entry) await appendAudit(tx, entry, auditDepsFrom(deps, nowIso))
      return result
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.uomCodeTaken')
    }
    throw err
  }
}

export async function deleteUom(
  actor: CatalogActor,
  rawId: string,
  deps?: CatalogServiceDeps,
): Promise<{ id: string }> {
  requireCatalogPermission(actor)
  const idRes = uuidSchema.safeParse(rawId)
  if (!idRes.success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid UOM id')
  }
  const id = idRes.data
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const existing = await findUomById(tx, actor.tenantId, id)
    if (!existing) {
      throw new AppError('VALIDATION_FAILED', 'UOM not found')
    }
    if (await isUomReferencedByActiveProductOrSkuUom(tx, actor.tenantId, id)) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.uomInUse')
    }

    await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      const ok = await tombstoneUomRow(tx, w, id, nowIso)
      if (!ok) {
        throw new AppError('VALIDATION_FAILED', 'UOM not found')
      }
    })
    const entry = buildEntityChangeEntry(UOM_AUDIT_SPEC, {
      verb: 'deleted',
      before: existing,
      after: null,
      actorUserId: actor.appUserId,
      occurredAt: nowIso,
    })
    if (entry) await appendAudit(tx, entry, auditDepsFrom(deps, nowIso))
    return { id }
  })
}
