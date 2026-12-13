import '@tanstack/react-start/server-only'
import { z } from 'zod'
import { appendAudit, buildEntityChangeEntry } from '~/modules/audit/public'
import { assertTenantNotInOperation, tenantHasDualTaxOutlet } from '~/modules/identity/public'
import { writeMaster } from '~/modules/sync/public'
import { withTenant, withTenantReadOnly } from '~/server/db'
import { AppError, isPgUniqueViolation } from '~/server/error-classify'
import { parseOrThrow } from '~/server/parse-or-throw'
import {
  createCategorySchema,
  updateCategorySchema,
  type CreateCategoryInput,
  type UpdateCategoryInput,
} from '../shared'
import { auditDepsFrom, toCategoryAuditRow } from './audit-rows'
import { CATEGORY_AUDIT_SPEC } from './audit-specs'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogPermission,
  requireCatalogView,
  type CatalogActor,
  type CatalogServiceDeps,
} from './auth'
import {
  findCategoriesWithoutEffectiveTax,
  findCategoryById,
  hasActiveChildCategories,
  hasActiveProductsInCategory,
  insertCategoryRow,
  listCategories as listCategoryRows,
  tombstoneCategoryRow,
  updateCategoryRow,
  type CategoryRow,
} from './category.repo'

const uuidSchema = z.string().uuid()

export async function listCategories(actor: CatalogActor): Promise<CategoryRow[]> {
  requireCatalogView(actor)
  return withTenantReadOnly(actor.tenantId, (tx) => listCategoryRows(tx, actor.tenantId))
}

/** True when any outlet charges PPN and PB1 together; the admin UI shows the product tax override only then. */
export async function getDualTaxState(actor: CatalogActor): Promise<{ hasDualTaxOutlet: boolean }> {
  requireCatalogView(actor)
  return withTenantReadOnly(actor.tenantId, async (tx) => ({
    hasDualTaxOutlet: await tenantHasDualTaxOutlet(tx, actor.tenantId),
  }))
}

/** Categories that still lack an effective tax (BR-TAX-016); used by the outlet tax form. */
export async function listCategoriesWithoutTax(actor: CatalogActor): Promise<CategoryRow[]> {
  requireCatalogView(actor)
  return withTenantReadOnly(actor.tenantId, async (tx) =>
    findCategoriesWithoutEffectiveTax(await listCategoryRows(tx, actor.tenantId)),
  )
}

export async function createCategory(
  actor: CatalogActor,
  rawInput: CreateCategoryInput,
  deps?: CatalogServiceDeps,
): Promise<CategoryRow> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(createCategorySchema, rawInput, 'Invalid category input')
  const parentId = parsed.parentId ?? null
  const id = newIdFrom(deps)
  const nowIso = nowIsoFrom(deps)

  try {
    return await withTenant(actor.tenantId, async (tx) => {
      if (parentId !== null) {
        const parent = await findCategoryById(tx, actor.tenantId, parentId)
        if (!parent) {
          throw new AppError('VALIDATION_FAILED', 'Parent category not found')
        }
        if (parent.parentId !== null) {
          throw new AppError('VALIDATION_FAILED', 'admin.catalog.categoryMaxDepth')
        }
      }

      const taxCode = parsed.taxCode ?? null
      if (parentId === null && taxCode === null && (await tenantHasDualTaxOutlet(tx, actor.tenantId))) {
        throw new AppError('VALIDATION_FAILED', 'admin.catalog.categoryTaxRequired')
      }

      const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, (w) =>
        insertCategoryRow(tx, w, {
          id,
          parentId,
          name: parsed.name,
          sortOrder: parsed.sortOrder,
          taxCode,
          nowIso,
        }),
      )
      const entry = buildEntityChangeEntry(CATEGORY_AUDIT_SPEC, {
        verb: 'created',
        before: null,
        after: await toCategoryAuditRow(tx, actor.tenantId, result),
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
      })
      if (entry) await appendAudit(tx, entry, auditDepsFrom(deps, nowIso))
      return result
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.categoryNameTaken')
    }
    throw err
  }
}

export async function updateCategory(
  actor: CatalogActor,
  rawInput: UpdateCategoryInput,
  deps?: CatalogServiceDeps,
): Promise<CategoryRow> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(updateCategorySchema, rawInput, 'Invalid category input')
  const nowIso = nowIsoFrom(deps)

  try {
    return await withTenant(actor.tenantId, async (tx) => {
      const existing = await findCategoryById(tx, actor.tenantId, parsed.id)
      if (!existing) {
        throw new AppError('VALIDATION_FAILED', 'Category not found')
      }

      if (parsed.parentId !== undefined && parsed.parentId !== null) {
        if (parsed.parentId === parsed.id) {
          throw new AppError('VALIDATION_FAILED', 'Category cannot be its own parent')
        }
        const parent = await findCategoryById(tx, actor.tenantId, parsed.parentId)
        if (!parent) {
          throw new AppError('VALIDATION_FAILED', 'Parent category not found')
        }
        if (parent.parentId !== null) {
          throw new AppError('VALIDATION_FAILED', 'admin.catalog.categoryMaxDepth')
        }
        const hasChildren = await hasActiveChildCategories(tx, actor.tenantId, parsed.id)
        if (hasChildren) {
          throw new AppError('VALIDATION_FAILED', 'admin.catalog.categoryMaxDepth')
        }
      }

      const nextParentId = parsed.parentId !== undefined ? parsed.parentId : existing.parentId
      const nextTaxCode = parsed.taxCode !== undefined ? parsed.taxCode : existing.taxCode
      const hasDualTax = await tenantHasDualTaxOutlet(tx, actor.tenantId)
      if (nextParentId === null && nextTaxCode === null && hasDualTax) {
        throw new AppError('VALIDATION_FAILED', 'admin.catalog.categoryTaxRequired')
      }
      if (
        (parsed.taxCode !== undefined && parsed.taxCode !== existing.taxCode) ||
        (parsed.parentId !== undefined &&
          parsed.parentId !== existing.parentId &&
          existing.taxCode === null &&
          hasDualTax)
      ) {
        await assertTenantNotInOperation(tx, actor.tenantId)
      }

      const beforeAudit = await toCategoryAuditRow(tx, actor.tenantId, existing)

      const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
        const updated = await updateCategoryRow(tx, w, {
          id: parsed.id,
          ...(parsed.parentId !== undefined ? { parentId: parsed.parentId } : {}),
          ...(parsed.name !== undefined ? { name: parsed.name } : {}),
          ...(parsed.sortOrder !== undefined ? { sortOrder: parsed.sortOrder } : {}),
          ...(parsed.taxCode !== undefined ? { taxCode: parsed.taxCode } : {}),
          nowIso,
        })
        if (!updated) {
          throw new AppError('VALIDATION_FAILED', 'Category not found')
        }
        return updated
      })
      const entry = buildEntityChangeEntry(CATEGORY_AUDIT_SPEC, {
        verb: 'updated',
        before: beforeAudit,
        after: await toCategoryAuditRow(tx, actor.tenantId, result),
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
      })
      if (entry) await appendAudit(tx, entry, auditDepsFrom(deps, nowIso))
      return result
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.categoryNameTaken')
    }
    throw err
  }
}

export async function deleteCategory(
  actor: CatalogActor,
  rawId: string,
  deps?: CatalogServiceDeps,
): Promise<{ id: string }> {
  requireCatalogPermission(actor)
  const idRes = uuidSchema.safeParse(rawId)
  if (!idRes.success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid category id')
  }
  const id = idRes.data
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const existing = await findCategoryById(tx, actor.tenantId, id)
    if (!existing) {
      throw new AppError('VALIDATION_FAILED', 'Category not found')
    }
    if (await hasActiveChildCategories(tx, actor.tenantId, id)) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.categoryHasChildren')
    }
    if (await hasActiveProductsInCategory(tx, actor.tenantId, id)) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.categoryHasProducts')
    }

    const beforeAudit = await toCategoryAuditRow(tx, actor.tenantId, existing)

    await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      const ok = await tombstoneCategoryRow(tx, w, id, nowIso)
      if (!ok) {
        throw new AppError('VALIDATION_FAILED', 'Category not found')
      }
    })
    const entry = buildEntityChangeEntry(CATEGORY_AUDIT_SPEC, {
      verb: 'deleted',
      before: beforeAudit,
      after: null,
      actorUserId: actor.appUserId,
      occurredAt: nowIso,
    })
    if (entry) await appendAudit(tx, entry, auditDepsFrom(deps, nowIso))
    return { id }
  })
}
