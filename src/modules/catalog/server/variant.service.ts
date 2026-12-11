import '@tanstack/react-start/server-only'
import { z } from 'zod'
import {
  appendAudit,
  appendAuditBatch,
  buildEntityChangeEntry,
  type AuditEntryInput,
} from '~/modules/audit/public'
import { writeMaster } from '~/modules/sync/public'
import { withTenant, withTenantReadOnly, type TenantTx } from '~/server/db'
import { AppError, isPgUniqueViolation } from '~/server/error-classify'
import { parseOrThrow } from '~/server/parse-or-throw'
import { auditDepsFrom, toSkuAuditRow, toSkuAuditRows } from './audit-rows'
import { SKU_AUDIT_SPEC } from './audit-specs'
import {
  generateSkus,
  planAttributeValueRename,
  previewAttributeValueRenameSchema,
  renameAttributeValueSchema,
  VariantLimitError,
  type AttributeValueRenamePlan,
  type AttributeValueRenamePreview,
  type ExistingSkuCombo,
  type RenameAttributeValueInput,
  type VariantAttributeInput,
  type VariantSkuForValueRename,
} from '../shared'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogPermission,
  requireCatalogView,
  type CatalogActor,
  type CatalogServiceDeps,
} from './auth'
import { tombstoneAvailabilityForSkus } from './availability.repo'
import { filterIdsWithTransactions } from './ports'
import { tombstonePriceEntriesForSkus } from './price.repo'
import { findProductById } from './product.repo'
import { tombstoneBarcodesBySkuUomIds } from './sku-uom-barcode.repo'
import { listSkuUomsBySkuIds, tombstoneSkuUomsBySkus, upsertSkuUomBatch } from './sku-uom.repo'
import {
  findSkuById,
  insertAttributeValueRow,
  insertSkuAttributeValueBatch,
  listAttributeValuesByAttributes,
  listProductAttributes,
  listSkuAttributeValueLinks,
  listSkusByIds,
  listSkusByProduct,
  tombstoneAttributeValueRow,
  tombstoneSkuAttributeValuesForSkus,
  tombstoneSkuRows,
  updateAttributeValueRow,
  updateSkuCodesAndLabels,
  updateSkuRow,
  upsertSkuBatch,
  type AttributeValueRow,
  type ProductAttributeRow,
  type SkuAttributeValueRow,
  type SkuRow,
} from './variant.repo'

const uuidSchema = z.string().uuid()

const addAttributeValueSchema = z.object({
  productId: z.string().uuid(),
  attributeId: z.string().uuid(),
  value: z.string().trim().min(1).max(40),
})

const removeAttributeValueSchema = z.object({
  productId: z.string().uuid(),
  attributeValueId: z.string().uuid(),
})

const updateSkuSchema = z.object({
  skuId: z.string().uuid(),
  skuCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9\-_.]{1,40}$/)
    .optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
})

export type AddAttributeValueInput = z.input<typeof addAttributeValueSchema>
export type RemoveAttributeValueInput = z.input<typeof removeAttributeValueSchema>
export type UpdateSkuInput = z.input<typeof updateSkuSchema>

export interface ProductVariantsView {
  attributes: Array<{
    attribute: ProductAttributeRow
    values: AttributeValueRow[]
  }>
  skus: SkuRow[]
  links: SkuAttributeValueRow[]
}

export async function listProductVariants(
  actor: CatalogActor,
  rawProductId: string,
): Promise<ProductVariantsView> {
  requireCatalogView(actor)
  const idRes = uuidSchema.safeParse(rawProductId)
  if (!idRes.success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid product id')
  }
  const productId = idRes.data

  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const attrs = await listProductAttributes(tx, actor.tenantId, productId)
    const values = await listAttributeValuesByAttributes(
      tx,
      actor.tenantId,
      attrs.map((a) => a.id),
    )
    const skus = await listSkusByProduct(tx, actor.tenantId, productId)
    const links = await listSkuAttributeValueLinks(
      tx,
      actor.tenantId,
      skus.map((s) => s.id),
    )

    const valuesByAttr = new Map<string, AttributeValueRow[]>()
    for (const v of values) {
      const arr = valuesByAttr.get(v.attributeId) ?? []
      arr.push(v)
      valuesByAttr.set(v.attributeId, arr)
    }

    return {
      attributes: attrs.map((attribute) => ({
        attribute,
        values: valuesByAttr.get(attribute.id) ?? [],
      })),
      skus,
      links,
    }
  })
}

export async function addAttributeValue(
  actor: CatalogActor,
  rawInput: AddAttributeValueInput,
  deps?: CatalogServiceDeps,
): Promise<{
  attributeValue: AttributeValueRow
  createdSkus: SkuRow[]
  version: number
}> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(addAttributeValueSchema, rawInput, 'Invalid attribute value input')
  const nowIso = nowIsoFrom(deps)
  const newValueId = newIdFrom(deps)

  try {
    return await withTenant(actor.tenantId, async (tx) => {
      const prod = await findProductById(tx, actor.tenantId, parsed.productId)
      if (!prod) {
        throw new AppError('VALIDATION_FAILED', 'Product not found')
      }
      if (!prod.hasVariants) {
        throw new AppError('VALIDATION_FAILED', 'Product does not have variants enabled')
      }

      const attrs = await listProductAttributes(tx, actor.tenantId, prod.id)
      const targetAttr = attrs.find((a) => a.id === parsed.attributeId)
      if (!targetAttr) {
        throw new AppError('VALIDATION_FAILED', 'Attribute not found on product')
      }

      const existingValues = await listAttributeValuesByAttributes(
        tx,
        actor.tenantId,
        attrs.map((a) => a.id),
      )
      const existingSkus = await listSkusByProduct(tx, actor.tenantId, prod.id)
      const existingLinks = await listSkuAttributeValueLinks(
        tx,
        actor.tenantId,
        existingSkus.map((s) => s.id),
      )

      const valuesByAttr = new Map<string, AttributeValueRow[]>()
      for (const v of existingValues) {
        const list = valuesByAttr.get(v.attributeId) ?? []
        list.push(v)
        valuesByAttr.set(v.attributeId, list)
      }

      const linksBySku = new Map<string, string[]>()
      for (const l of existingLinks) {
        const arr = linksBySku.get(l.skuId) ?? []
        arr.push(l.attributeValueId)
        linksBySku.set(l.skuId, arr)
      }

      const domainAttrs: VariantAttributeInput[] = attrs.map((a) => {
        const currentVals = (valuesByAttr.get(a.id) ?? []).map((v) => ({
          id: v.id,
          value: v.value,
        }))
        if (a.id === targetAttr.id) {
          currentVals.push({ id: newValueId, value: parsed.value })
        }
        return { name: a.name, values: currentVals }
      })

      const existingCombos: ExistingSkuCombo[] = existingSkus.map((s) => ({
        combo: linksBySku.get(s.id) ?? [],
        skuCode: s.skuCode,
      }))

      let toCreate: ReturnType<typeof generateSkus>['create']
      try {
        toCreate = generateSkus({
          productCode: prod.code,
          attributes: domainAttrs,
          existing: existingCombos,
        }).create
      } catch (err) {
        if (err instanceof VariantLimitError) {
          throw new AppError('VALIDATION_FAILED', err.message, { params: err.params })
        }
        throw err
      }

      const targetExistingCount = (valuesByAttr.get(targetAttr.id) ?? []).length
      const nextSortStart = existingSkus.reduce((max, s) => Math.max(max, s.sortOrder + 1), 0)

      const { version, result } = await writeMaster(
        tx,
        { actorUserId: actor.appUserId },
        async (w) => {
          const createdValue = await insertAttributeValueRow(tx, w.tenantId, w.actorUserId, {
            id: newValueId,
            attributeId: targetAttr.id,
            value: parsed.value,
            sortOrder: targetExistingCount,
            nowIso,
          })

          const skuItems = toCreate.map((spec, idx) => ({
            id: newIdFrom(deps),
            productId: prod.id,
            skuCode: spec.skuCode,
            variantLabel: spec.variantLabel,
            isDefault: false,
            isActive: true,
            sortOrder: nextSortStart + idx,
            nowIso,
          }))
          await upsertSkuBatch(tx, w, skuItems)
          await insertSkuAttributeValueBatch(
            tx,
            w.tenantId,
            w.actorUserId,
            toCreate.flatMap((spec, idx) =>
              spec.valueIds.map((valId) => ({
                id: newIdFrom(deps),
                skuId: skuItems[idx]!.id,
                attributeValueId: valId,
                nowIso,
              })),
            ),
          )
          await upsertSkuUomBatch(
            tx,
            w,
            skuItems.map((s) => ({
              id: newIdFrom(deps),
              skuId: s.id,
              uomId: prod.baseUomId,
              conversionFactor: '1',
              isBase: true,
              nowIso,
            })),
          )
          const newSkuIds = skuItems.map((s) => s.id)
          const newSkuById = new Map(
            (await listSkusByIds(tx, w.tenantId, newSkuIds)).map((s) => [s.id, s] as const),
          )
          const createdSkus: SkuRow[] = newSkuIds.flatMap((id) => newSkuById.get(id) ?? [])

          return { attributeValue: createdValue, createdSkus }
        },
      )

      if (result.createdSkus.length > 0) {
        const batchId = newIdFrom(deps)
        const entries: AuditEntryInput[] = []
        for (const after of await toSkuAuditRows(tx, actor.tenantId, result.createdSkus)) {
          const entry = buildEntityChangeEntry(SKU_AUDIT_SPEC, {
            verb: 'created',
            before: null,
            after,
            actorUserId: actor.appUserId,
            occurredAt: nowIso,
            batchId,
          })
          if (entry) entries.push(entry)
        }
        if (entries.length > 0) {
          await appendAuditBatch(tx, entries, auditDepsFrom(deps, nowIso))
        }
      }

      return { ...result, version }
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.duplicateVariantOrCode')
    }
    throw err
  }
}

export async function removeAttributeValue(
  actor: CatalogActor,
  rawInput: RemoveAttributeValueInput,
  deps?: CatalogServiceDeps,
): Promise<{ removedSkuIds: string[]; version: number }> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(removeAttributeValueSchema, rawInput, 'Invalid attribute value input')
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const prod = await findProductById(tx, actor.tenantId, parsed.productId)
    if (!prod || !prod.hasVariants) {
      throw new AppError('VALIDATION_FAILED', 'Variant product not found')
    }

    const attrs = await listProductAttributes(tx, actor.tenantId, prod.id)
    const values = await listAttributeValuesByAttributes(
      tx,
      actor.tenantId,
      attrs.map((a) => a.id),
    )
    const targetVal = values.find((v) => v.id === parsed.attributeValueId)
    if (!targetVal) {
      throw new AppError('VALIDATION_FAILED', 'Attribute value not found')
    }

    const siblingCount = values.filter((v) => v.attributeId === targetVal.attributeId).length
    if (siblingCount <= 1) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.cannotRemoveLastAttributeValue')
    }

    const skus = await listSkusByProduct(tx, actor.tenantId, prod.id)
    const links = await listSkuAttributeValueLinks(
      tx,
      actor.tenantId,
      skus.map((s) => s.id),
    )

    const affectedSkuIds = Array.from(
      new Set(links.filter((l) => l.attributeValueId === targetVal.id).map((l) => l.skuId)),
    )

    if (skus.length - affectedSkuIds.length <= 0) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.cannotRemoveAllSkus')
    }

    const skusWithTransactions = await filterIdsWithTransactions(affectedSkuIds, tx)
    if (skusWithTransactions.size > 0) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.variantInUse')
    }

    const skuById = new Map(skus.map((s) => [s.id, s]))
    const beforeSkus = await toSkuAuditRows(
      tx,
      actor.tenantId,
      affectedSkuIds.map((id) => skuById.get(id)).filter((s): s is SkuRow => Boolean(s)),
    )

    const affectedSkuUoms = await listSkuUomsBySkuIds(tx, actor.tenantId, affectedSkuIds)
    const affectedSkuUomIds = affectedSkuUoms.map((u) => u.id)

    const { version } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      await tombstonePriceEntriesForSkus(tx, w, affectedSkuIds, nowIso)
      await tombstoneSkuUomsBySkus(tx, w, affectedSkuIds, nowIso)
      await tombstoneAvailabilityForSkus(tx, w, affectedSkuIds, nowIso)
      await tombstoneSkuAttributeValuesForSkus(tx, w.tenantId, w.actorUserId, affectedSkuIds, nowIso)
      await tombstoneSkuRows(tx, w, affectedSkuIds, nowIso)
      await tombstoneBarcodesBySkuUomIds(tx, w, affectedSkuUomIds, nowIso)
      await tombstoneAttributeValueRow(tx, w.tenantId, w.actorUserId, targetVal.id, nowIso)
    })

    if (beforeSkus.length > 0) {
      const batchId = newIdFrom(deps)
      const entries = beforeSkus
        .map((before) =>
          buildEntityChangeEntry(SKU_AUDIT_SPEC, {
            verb: 'deleted',
            before,
            after: null,
            actorUserId: actor.appUserId,
            occurredAt: nowIso,
            batchId,
          }),
        )
        .filter((e): e is AuditEntryInput => e !== null)
      if (entries.length > 0) {
        await appendAuditBatch(tx, entries, auditDepsFrom(deps, nowIso))
      }
    }

    return { removedSkuIds: affectedSkuIds, version }
  })
}

interface ValueRenameContext {
  product: { id: string; code: string }
  target: AttributeValueRow
  skus: SkuRow[]
  plan: AttributeValueRenamePlan
}

/** Loads a variant product and plans the rename of one of its attribute values (BR-CAT-030). */
async function loadValueRenameContext(
  tx: TenantTx,
  tenantId: string,
  input: { productId: string; attributeValueId: string; value: string },
): Promise<ValueRenameContext> {
  const prod = await findProductById(tx, tenantId, input.productId)
  if (!prod || !prod.hasVariants) {
    throw new AppError('VALIDATION_FAILED', 'Variant product not found')
  }
  const attrs = await listProductAttributes(tx, tenantId, prod.id)
  const values = await listAttributeValuesByAttributes(
    tx,
    tenantId,
    attrs.map((a) => a.id),
  )
  const target = values.find((v) => v.id === input.attributeValueId)
  if (!target) {
    throw new AppError('VALIDATION_FAILED', 'Attribute value not found')
  }
  const newLower = input.value.toLowerCase()
  const taken = values.some(
    (v) =>
      v.attributeId === target.attributeId &&
      v.id !== target.id &&
      v.value.toLowerCase() === newLower,
  )
  if (taken) {
    throw new AppError('VALIDATION_FAILED', 'admin.catalog.attributeValueTaken')
  }

  const skus = await listSkusByProduct(tx, tenantId, prod.id)
  const links = await listSkuAttributeValueLinks(
    tx,
    tenantId,
    skus.map((s) => s.id),
  )
  const valueIdsBySku = new Map<string, Set<string>>()
  for (const l of links) {
    const set = valueIdsBySku.get(l.skuId) ?? new Set<string>()
    set.add(l.attributeValueId)
    valueIdsBySku.set(l.skuId, set)
  }

  const planSkus: VariantSkuForValueRename[] = []
  for (const s of skus) {
    const linked = valueIdsBySku.get(s.id) ?? new Set<string>()
    const ordered: Array<{ id: string; value: string }> = []
    for (const a of attrs) {
      const v = values.find((x) => x.attributeId === a.id && linked.has(x.id))
      if (v) ordered.push({ id: v.id, value: v.value })
    }
    // Incomplete links never come from generateSkus; an empty list leaves the SKU untouched.
    planSkus.push({
      id: s.id,
      skuCode: s.skuCode,
      variantLabel: s.variantLabel,
      values: ordered.length === attrs.length ? ordered : [],
    })
  }

  return {
    product: { id: prod.id, code: prod.code },
    target,
    skus,
    plan: planAttributeValueRename({
      productCode: prod.code,
      valueId: target.id,
      newValue: input.value,
      skus: planSkus,
    }),
  }
}

export async function previewAttributeValueRename(
  actor: CatalogActor,
  rawInput: unknown,
): Promise<AttributeValueRenamePreview> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(
    previewAttributeValueRenameSchema,
    rawInput,
    'Invalid attribute value input',
  )
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const ctx = await loadValueRenameContext(tx, actor.tenantId, parsed)
    return { oldValue: ctx.target.value, plan: ctx.plan }
  })
}

export async function renameAttributeValue(
  actor: CatalogActor,
  rawInput: RenameAttributeValueInput,
  deps?: CatalogServiceDeps,
): Promise<{ updatedSkuIds: string[]; version: number | null }> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(renameAttributeValueSchema, rawInput, 'Invalid attribute value input')
  const nowIso = nowIsoFrom(deps)

  try {
    return await withTenant(actor.tenantId, async (tx) => {
      const ctx = await loadValueRenameContext(tx, actor.tenantId, parsed)
      if (ctx.target.value === parsed.value) {
        return { updatedSkuIds: [], version: null }
      }

      const codeById = new Map<string, string>()
      if (parsed.renameSkuCodes) {
        for (const r of ctx.plan.rename) codeById.set(r.id, r.to)
      }
      const labelById = new Map(ctx.plan.labels.map((l) => [l.id, l.to]))
      const touchedIds = Array.from(new Set([...labelById.keys(), ...codeById.keys()]))

      const skuById = new Map(ctx.skus.map((s) => [s.id, s]))
      const beforeAudits = new Map(
        (await toSkuAuditRows(tx, actor.tenantId, touchedIds.map((id) => skuById.get(id)!))).map(
          (a) => [a.id, a] as const,
        ),
      )

      const { version, result } = await writeMaster(
        tx,
        { actorUserId: actor.appUserId },
        async (w) => {
          const ok = await updateAttributeValueRow(tx, w.tenantId, w.actorUserId, {
            id: ctx.target.id,
            value: parsed.value,
            nowIso,
          })
          if (!ok) {
            throw new AppError('VALIDATION_FAILED', 'Attribute value not found')
          }
          return updateSkuCodesAndLabels(
            tx,
            w,
            touchedIds.map((id) => {
              const label = labelById.get(id)
              const code = codeById.get(id)
              return {
                id,
                ...(label !== undefined ? { variantLabel: label } : {}),
                ...(code !== undefined ? { skuCode: code } : {}),
              }
            }),
            nowIso,
          )
        },
      )

      if (result.length > 0) {
        const batchId = newIdFrom(deps)
        const entries: AuditEntryInput[] = []
        for (const after of await toSkuAuditRows(tx, actor.tenantId, result)) {
          const entry = buildEntityChangeEntry(SKU_AUDIT_SPEC, {
            verb: 'updated',
            before: beforeAudits.get(after.id)!,
            after,
            actorUserId: actor.appUserId,
            occurredAt: nowIso,
            batchId,
          })
          if (entry) entries.push(entry)
        }
        if (entries.length > 0) {
          await appendAuditBatch(tx, entries, auditDepsFrom(deps, nowIso))
        }
      }

      return { updatedSkuIds: result.map((s) => s.id), version }
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.skuCodeTaken')
    }
    throw err
  }
}

export async function updateSku(
  actor: CatalogActor,
  rawInput: UpdateSkuInput,
  deps?: CatalogServiceDeps,
): Promise<SkuRow> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(updateSkuSchema, rawInput, 'Invalid SKU input')
  const nowIso = nowIsoFrom(deps)

  try {
    return await withTenant(actor.tenantId, async (tx) => {
      const existing = await findSkuById(tx, actor.tenantId, parsed.skuId)
      if (!existing) {
        throw new AppError('VALIDATION_FAILED', 'SKU not found')
      }
      const codeChanges = parsed.skuCode !== undefined && parsed.skuCode !== existing.skuCode
      // Deactivating the only SKU of a product without variants duplicates the product status.
      const deactivates = parsed.isActive === false && existing.isActive
      if (codeChanges || deactivates) {
        const product = await findProductById(tx, actor.tenantId, existing.productId)
        if (product && !product.hasVariants) {
          throw new AppError(
            'VALIDATION_FAILED',
            codeChanges
              ? 'admin.catalog.defaultSkuCodeFollowsProduct'
              : 'admin.catalog.defaultSkuStatusFollowsProduct',
          )
        }
      }
      const beforeAudit = await toSkuAuditRow(tx, actor.tenantId, existing)

      const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
        const updated = await updateSkuRow(tx, w, {
          id: parsed.skuId,
          ...(parsed.skuCode !== undefined ? { skuCode: parsed.skuCode } : {}),
          ...(parsed.isActive !== undefined ? { isActive: parsed.isActive } : {}),
          ...(parsed.sortOrder !== undefined ? { sortOrder: parsed.sortOrder } : {}),
          nowIso,
        })
        if (!updated) {
          throw new AppError('VALIDATION_FAILED', 'SKU not found')
        }
        return updated
      })
      const entry = buildEntityChangeEntry(SKU_AUDIT_SPEC, {
        verb: 'updated',
        before: beforeAudit,
        after: await toSkuAuditRow(tx, actor.tenantId, result),
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
      })
      if (entry) await appendAudit(tx, entry, auditDepsFrom(deps, nowIso))
      return result
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.skuCodeTaken')
    }
    throw err
  }
}
