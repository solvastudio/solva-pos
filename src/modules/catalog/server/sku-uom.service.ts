import '@tanstack/react-start/server-only'
import { z } from 'zod'
import { cmpQty, normalizeQty, parseQty, QtyError, type Qty } from '~/lib/kernel'
import {
  appendAudit,
  appendAuditBatch,
  buildEntityChangeEntry,
  type AuditEntryInput,
} from '~/modules/audit/public'
import { writeMaster } from '~/modules/sync/public'
import { withTenant, withTenantReadOnly } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { parseOrThrow } from '~/server/parse-or-throw'
import { auditDepsFrom, loadSkuLabels, toSkuUomAuditRow } from './audit-rows'
import { SKU_UOM_AUDIT_SPEC } from './audit-specs'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogPermission,
  requireCatalogView,
  type CatalogActor,
  type CatalogServiceDeps,
} from './auth'
import {
  listActivePriceEntriesBySku,
  tombstonePriceEntriesForSkuUom,
  upsertPriceEntryBatch,
} from './price.repo'
import { priceSnapshot } from './price.service'
import { findProductById } from './product.repo'
import { tombstoneBarcodesBySkuUomIds } from './sku-uom-barcode.repo'
import {
  findSkuUomById,
  findSkuUomBySkuAndUom,
  listSkuUomsBySkuIds,
  tombstoneSkuUomRow,
  updateSkuUomRow,
  upsertSkuUomRow,
  type SkuUomRow,
} from './sku-uom.repo'
import { findUomById } from './uom.repo'
import { findSkuById } from './variant.repo'

const uuidSchema = z.string().uuid()

const addSkuUomSchema = z.object({
  skuId: z.string().uuid(),
  uomId: z.string().uuid(),
  conversionFactor: z.string().trim().min(1),
})

const updateSkuUomSchema = z.object({
  id: z.string().uuid(),
  conversionFactor: z.string().trim().min(1).optional(),
  /** Optional price changes saved in the same transaction (BR-UOM-006). `outletId: null` = default price. */
  priceUpdates: z
    .array(
      z.object({
        outletId: z.string().uuid().nullable(),
        price: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      }),
    )
    .max(500)
    .optional(),
})

export type AddSkuUomInput = z.input<typeof addSkuUomSchema>
export type UpdateSkuUomInput = z.input<typeof updateSkuUomSchema>

function validatePositiveConversionFactor(rawFactor: string): Qty {
  let qty: Qty
  try {
    qty = parseQty(rawFactor)
  } catch (err) {
    if (err instanceof QtyError) {
      throw new AppError('VALIDATION_FAILED', err.message)
    }
    throw err
  }
  if (cmpQty(qty, '0' as Qty) <= 0) {
    throw new AppError('VALIDATION_FAILED', 'Conversion factor must be greater than zero')
  }
  return normalizeQty(qty)
}

export async function listSkuUoms(actor: CatalogActor, rawSkuId: string): Promise<SkuUomRow[]> {
  requireCatalogView(actor)
  const idRes = uuidSchema.safeParse(rawSkuId)
  if (!idRes.success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid SKU id')
  }
  return withTenantReadOnly(actor.tenantId, (tx) => listSkuUomsBySkuIds(tx, actor.tenantId, [idRes.data]))
}

export async function addSkuUom(
  actor: CatalogActor,
  rawInput: AddSkuUomInput,
  deps?: CatalogServiceDeps,
): Promise<SkuUomRow> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(addSkuUomSchema, rawInput, 'Invalid SKU-UOM input')
  const normalizedFactor = validatePositiveConversionFactor(parsed.conversionFactor)
  const nowIso = nowIsoFrom(deps)
  const nextId = newIdFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const skuRow = await findSkuById(tx, actor.tenantId, parsed.skuId)
    if (!skuRow) {
      throw new AppError('VALIDATION_FAILED', 'SKU not found')
    }
    const productRow = await findProductById(tx, actor.tenantId, skuRow.productId)
    if (!productRow) {
      throw new AppError('VALIDATION_FAILED', 'Product not found')
    }
    if (parsed.uomId === productRow.baseUomId) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.baseUomAlreadyAttached')
    }

    const uomRow = await findUomById(tx, actor.tenantId, parsed.uomId)
    if (!uomRow) {
      throw new AppError('VALIDATION_FAILED', 'UOM not found')
    }

    const existing = await findSkuUomBySkuAndUom(tx, actor.tenantId, parsed.skuId, parsed.uomId)
    if (existing) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.uomAlreadyAttached')
    }

    const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, (w) =>
      upsertSkuUomRow(tx, w, {
        id: nextId,
        skuId: parsed.skuId,
        uomId: parsed.uomId,
        conversionFactor: normalizedFactor,
        isBase: false,
        nowIso,
      }),
    )
    const entry = buildEntityChangeEntry(SKU_UOM_AUDIT_SPEC, {
      verb: 'created',
      before: null,
      after: await toSkuUomAuditRow(tx, actor.tenantId, result),
      actorUserId: actor.appUserId,
      occurredAt: nowIso,
    })
    if (entry) await appendAudit(tx, entry, auditDepsFrom(deps, nowIso))
    return result
  })
}

export async function updateSkuUom(
  actor: CatalogActor,
  rawInput: UpdateSkuUomInput,
  deps?: CatalogServiceDeps,
): Promise<SkuUomRow> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(updateSkuUomSchema, rawInput, 'Invalid SKU-UOM input')
  const normalizedFactor =
    parsed.conversionFactor !== undefined
      ? validatePositiveConversionFactor(parsed.conversionFactor)
      : undefined

  const seenOutletKeys = new Set<string>()
  for (const pu of parsed.priceUpdates ?? []) {
    const key = pu.outletId ?? 'NULL'
    if (seenOutletKeys.has(key)) {
      throw new AppError('VALIDATION_FAILED', 'Duplicate outlet in price updates')
    }
    seenOutletKeys.add(key)
    if (pu.outletId === null) {
      requireCatalogPermission(actor, { requireTenantWide: true })
    } else {
      requireCatalogPermission(actor, { outletId: pu.outletId })
    }
  }

  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const existing = await findSkuUomById(tx, actor.tenantId, parsed.id)
    if (!existing) {
      throw new AppError('VALIDATION_FAILED', 'SKU-UOM not found')
    }
    if (existing.isBase && normalizedFactor !== undefined && normalizedFactor !== '1') {
      throw new AppError('VALIDATION_FAILED', 'Base UOM conversion factor must remain 1')
    }

    const factorChanged =
      normalizedFactor !== undefined &&
      cmpQty(parseQty(normalizedFactor), parseQty(existing.conversionFactor)) !== 0

    const existingPrices = (parsed.priceUpdates?.length ?? 0) > 0
      ? (await listActivePriceEntriesBySku(tx, actor.tenantId, existing.skuId)).filter(
          (p) => p.uomId === existing.uomId,
        )
      : []
    const beforePrices = new Map(existingPrices.map((p) => [p.outletId ?? 'NULL', p]))
    const changedPrices = (parsed.priceUpdates ?? []).filter(
      (p) => beforePrices.get(p.outletId ?? 'NULL')?.price !== p.price,
    )

    if (!factorChanged && changedPrices.length === 0) {
      return existing
    }

    const beforeAudit = factorChanged ? await toSkuUomAuditRow(tx, actor.tenantId, existing) : null

    const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      let updated = existing
      if (factorChanged) {
        const nextRow = await updateSkuUomRow(tx, w, {
          id: existing.id,
          conversionFactor: normalizedFactor,
          nowIso,
        })
        if (!nextRow) {
          throw new AppError('VALIDATION_FAILED', 'SKU-UOM not found')
        }
        updated = nextRow
      }
      if (changedPrices.length > 0) {
        await upsertPriceEntryBatch(
          tx,
          w,
          changedPrices.map((p) => ({
            id: beforePrices.get(p.outletId ?? 'NULL')?.id ?? newIdFrom(deps),
            skuId: existing.skuId,
            uomId: existing.uomId,
            outletId: p.outletId,
            price: p.price,
            currency: 'IDR',
            nowIso,
          })),
        )
      }
      return updated
    })

    const batchId = newIdFrom(deps)
    const entries: AuditEntryInput[] = []
    if (factorChanged && beforeAudit) {
      const entry = buildEntityChangeEntry(SKU_UOM_AUDIT_SPEC, {
        verb: 'updated',
        before: beforeAudit,
        after: await toSkuUomAuditRow(tx, actor.tenantId, result),
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
        batchId,
      })
      if (entry) entries.push(entry)
    }

    if (changedPrices.length > 0) {
      const afterPriceRows = (
        await listActivePriceEntriesBySku(tx, actor.tenantId, existing.skuId)
      ).filter((p) => p.uomId === existing.uomId)
      const afterPrices = new Map(afterPriceRows.map((p) => [p.outletId ?? 'NULL', p]))
      const labels = await loadSkuLabels(tx, actor.tenantId, [existing.skuId])
      const skuInfo = labels.get(existing.skuId)
      for (const pu of changedPrices) {
        const key = pu.outletId ?? 'NULL'
        const beforeRow = beforePrices.get(key) ?? null
        const afterRow = afterPrices.get(key)
        if (!afterRow || beforeRow?.price === afterRow.price) continue
        entries.push({
          action: 'price.changed',
          entityType: 'price_entry',
          entityId: afterRow.id,
          outletId: afterRow.outletId,
          beforeData: priceSnapshot(beforeRow),
          afterData: priceSnapshot(afterRow),
          actorUserId: actor.appUserId,
          occurredAt: nowIso,
          batchId,
          ...(skuInfo
            ? { entityLabel: skuInfo.label, rootEntityType: 'product', rootEntityId: skuInfo.productId }
            : {}),
        })
      }
    }

    if (entries.length > 0) {
      await appendAuditBatch(tx, entries, auditDepsFrom(deps, nowIso))
    }
    return result
  })
}

export async function removeSkuUom(
  actor: CatalogActor,
  rawId: string,
  deps?: CatalogServiceDeps,
): Promise<{ id: string }> {
  requireCatalogPermission(actor)
  const idRes = uuidSchema.safeParse(rawId)
  if (!idRes.success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid SKU-UOM id')
  }
  const id = idRes.data
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const existing = await findSkuUomById(tx, actor.tenantId, id)
    if (!existing) {
      throw new AppError('VALIDATION_FAILED', 'SKU-UOM not found')
    }
    if (existing.isBase) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.cannotRemoveBaseUom')
    }

    const beforeAudit = await toSkuUomAuditRow(tx, actor.tenantId, existing)

    await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      await tombstonePriceEntriesForSkuUom(tx, w, existing.skuId, existing.uomId, nowIso)
      const ok = await tombstoneSkuUomRow(tx, w, existing.id, nowIso)
      if (!ok) {
        throw new AppError('VALIDATION_FAILED', 'SKU-UOM not found')
      }
      await tombstoneBarcodesBySkuUomIds(tx, w, [existing.id], nowIso)
    })
    const entry = buildEntityChangeEntry(SKU_UOM_AUDIT_SPEC, {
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
