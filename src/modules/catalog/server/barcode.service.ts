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
import {
  barcodeKey,
  barcodeWarnings,
  buildInternalEan13,
  MAX_BARCODES_PER_SKU_UOM,
  type BarcodeWarning,
} from '../domain/barcode'
import { barcodeTextSchema } from '../shared'
import { auditDepsFrom, toSkuUomBarcodeAuditRow } from './audit-rows'
import { SKU_UOM_BARCODE_AUDIT_SPEC } from './audit-specs'
import {
  newIdFrom,
  nowIsoFrom,
  requireCatalogPermission,
  requireCatalogView,
  type CatalogActor,
  type CatalogServiceDeps,
} from './auth'
import { reserveNextBarcodeSequence } from './barcode-sequence.repo'
import {
  countActiveBarcodes,
  findActiveBarcodeById,
  findBarcodeHolderByKey,
  insertBarcodeRow,
  listBarcodesBySkuUomIds,
  maxBarcodeSortOrder,
  setBarcodePrimaryFlag,
  tombstoneBarcodeRow,
  type BarcodeHolder,
  type SkuUomBarcodeRow,
} from './sku-uom-barcode.repo'
import { findSkuUomById } from './sku-uom.repo'

const addBarcodeSchema = z.object({ skuUomId: z.string().uuid(), barcode: barcodeTextSchema })
const generateBarcodeSchema = z.object({ skuUomId: z.string().uuid() })
const barcodeIdSchema = z.object({ id: z.string().uuid() })
const checkBarcodeSchema = z.object({
  barcode: barcodeTextSchema,
  skuUomId: z.string().uuid().optional(),
})

export interface BarcodeCheckResult {
  barcode: string
  barcodeKey: string
  status: 'FREE' | 'TAKEN'
  holder: {
    productName: string
    variantLabel: string | null
    uomCode: string
    productIsActive: boolean
    sameSkuUom: boolean
  } | null
  warnings: BarcodeWarning[]
}

function holderLabel(h: BarcodeHolder): string {
  return h.variantLabel ? `${h.productName} — ${h.variantLabel}` : h.productName
}

async function assertBarcodeFree(tx: TenantTx, tenantId: string, key: string): Promise<void> {
  const holder = await findBarcodeHolderByKey(tx, tenantId, key)
  if (holder) {
    throw new AppError('VALIDATION_FAILED', 'admin.catalog.barcodeTakenBy', {
      params: { product: holderLabel(holder) },
    })
  }
}

export async function addBarcode(
  actor: CatalogActor,
  rawInput: unknown,
  deps?: CatalogServiceDeps,
): Promise<SkuUomBarcodeRow> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(addBarcodeSchema, rawInput, 'Invalid barcode input')
  const barcode = parsed.barcode
  const key = barcodeKey(barcode)
  const nowIso = nowIsoFrom(deps)
  const nextId = newIdFrom(deps)

  try {
    return await withTenant(actor.tenantId, async (tx) => {
      const skuUomRow = await findSkuUomById(tx, actor.tenantId, parsed.skuUomId)
      if (!skuUomRow) {
        throw new AppError('VALIDATION_FAILED', 'SKU-UOM not found')
      }
      const count = await countActiveBarcodes(tx, actor.tenantId, parsed.skuUomId)
      if (count >= MAX_BARCODES_PER_SKU_UOM) {
        throw new AppError('VALIDATION_FAILED', 'admin.catalog.barcodeLimitReached')
      }
      await assertBarcodeFree(tx, actor.tenantId, key)

      const isPrimary = count === 0
      const sortOrder = (await maxBarcodeSortOrder(tx, actor.tenantId, parsed.skuUomId)) + 1

      const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, (w) =>
        insertBarcodeRow(tx, w, {
          id: nextId,
          skuUomId: parsed.skuUomId,
          barcode,
          barcodeKey: key,
          isPrimary,
          sortOrder,
          nowIso,
        }),
      )

      const entry = buildEntityChangeEntry(SKU_UOM_BARCODE_AUDIT_SPEC, {
        verb: 'created',
        before: null,
        after: await toSkuUomBarcodeAuditRow(tx, actor.tenantId, result),
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
      })
      if (entry) await appendAudit(tx, entry, auditDepsFrom(deps, nowIso))
      return result
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.barcodeTaken')
    }
    throw err
  }
}

export async function generateBarcode(
  actor: CatalogActor,
  rawInput: unknown,
  deps?: CatalogServiceDeps,
): Promise<SkuUomBarcodeRow> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(generateBarcodeSchema, rawInput, 'Invalid barcode input')
  const nowIso = nowIsoFrom(deps)
  const nextId = newIdFrom(deps)

  try {
    return await withTenant(actor.tenantId, async (tx) => {
      const skuUomRow = await findSkuUomById(tx, actor.tenantId, parsed.skuUomId)
      if (!skuUomRow) {
        throw new AppError('VALIDATION_FAILED', 'SKU-UOM not found')
      }
      const count = await countActiveBarcodes(tx, actor.tenantId, parsed.skuUomId)
      if (count >= MAX_BARCODES_PER_SKU_UOM) {
        throw new AppError('VALIDATION_FAILED', 'admin.catalog.barcodeLimitReached')
      }

      let code: string | null = null
      for (let attempt = 0; attempt < 1000; attempt += 1) {
        const seq = await reserveNextBarcodeSequence(tx, actor.tenantId)
        let candidate: string
        try {
          candidate = buildInternalEan13(seq)
        } catch {
          throw new AppError('VALIDATION_FAILED', 'admin.catalog.barcodeGenerateFailed')
        }
        const holder = await findBarcodeHolderByKey(tx, actor.tenantId, barcodeKey(candidate))
        if (!holder) {
          code = candidate
          break
        }
      }
      if (code === null) {
        throw new AppError('VALIDATION_FAILED', 'admin.catalog.barcodeGenerateFailed')
      }

      const isPrimary = count === 0
      const sortOrder = (await maxBarcodeSortOrder(tx, actor.tenantId, parsed.skuUomId)) + 1

      const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, (w) =>
        insertBarcodeRow(tx, w, {
          id: nextId,
          skuUomId: parsed.skuUomId,
          barcode: code,
          barcodeKey: barcodeKey(code),
          isPrimary,
          sortOrder,
          nowIso,
        }),
      )

      const entry = buildEntityChangeEntry(SKU_UOM_BARCODE_AUDIT_SPEC, {
        verb: 'created',
        before: null,
        after: await toSkuUomBarcodeAuditRow(tx, actor.tenantId, result),
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
      })
      if (entry) await appendAudit(tx, entry, auditDepsFrom(deps, nowIso))
      return result
    })
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.barcodeTaken')
    }
    throw err
  }
}

export async function removeBarcode(
  actor: CatalogActor,
  rawInput: unknown,
  deps?: CatalogServiceDeps,
): Promise<{ removedId: string; promotedId: string | null }> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(barcodeIdSchema, rawInput, 'Invalid barcode id')
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const existing = await findActiveBarcodeById(tx, actor.tenantId, parsed.id)
    if (!existing) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.barcodeNotFound')
    }

    const beforeRemoved = await toSkuUomBarcodeAuditRow(tx, actor.tenantId, existing)

    const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      await tombstoneBarcodeRow(tx, w, existing.id, nowIso)
      let promoted: { before: SkuUomBarcodeRow; after: SkuUomBarcodeRow } | null = null
      if (existing.isPrimary) {
        const remaining = await listBarcodesBySkuUomIds(tx, actor.tenantId, [existing.skuUomId])
        const next = remaining[0]
        if (next) {
          const updated = await setBarcodePrimaryFlag(tx, w, next.id, true, nowIso)
          if (updated) {
            promoted = { before: next, after: updated }
          }
        }
      }
      return promoted
    })

    const batchId = result ? newIdFrom(deps) : undefined
    const entries: AuditEntryInput[] = []
    const removedEntry = buildEntityChangeEntry(SKU_UOM_BARCODE_AUDIT_SPEC, {
      verb: 'deleted',
      before: beforeRemoved,
      after: null,
      actorUserId: actor.appUserId,
      occurredAt: nowIso,
      ...(batchId ? { batchId } : {}),
    })
    if (removedEntry) entries.push(removedEntry)

    if (result) {
      const beforePromoted = await toSkuUomBarcodeAuditRow(tx, actor.tenantId, result.before)
      const afterPromoted = await toSkuUomBarcodeAuditRow(tx, actor.tenantId, result.after)
      const promotedEntry = buildEntityChangeEntry(SKU_UOM_BARCODE_AUDIT_SPEC, {
        verb: 'updated',
        before: beforePromoted,
        after: afterPromoted,
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
        batchId,
      })
      if (promotedEntry) entries.push(promotedEntry)
    }

    if (entries.length > 0) {
      await appendAuditBatch(tx, entries, auditDepsFrom(deps, nowIso))
    }

    return { removedId: existing.id, promotedId: result?.after.id ?? null }
  })
}

export async function setPrimaryBarcode(
  actor: CatalogActor,
  rawInput: unknown,
  deps?: CatalogServiceDeps,
): Promise<SkuUomBarcodeRow> {
  requireCatalogPermission(actor)
  const parsed = parseOrThrow(barcodeIdSchema, rawInput, 'Invalid barcode id')
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const existing = await findActiveBarcodeById(tx, actor.tenantId, parsed.id)
    if (!existing) {
      throw new AppError('VALIDATION_FAILED', 'admin.catalog.barcodeNotFound')
    }
    if (existing.isPrimary) {
      return existing
    }

    const siblings = await listBarcodesBySkuUomIds(tx, actor.tenantId, [existing.skuUomId])
    const prevPrimary = siblings.find((b) => b.isPrimary) ?? null
    const beforeTargetAudit = await toSkuUomBarcodeAuditRow(tx, actor.tenantId, existing)
    const beforePrevAudit = prevPrimary
      ? await toSkuUomBarcodeAuditRow(tx, actor.tenantId, prevPrimary)
      : null

    const { result } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      // Clear the previous primary first so the partial unique index never collides.
      const prevUpdated = prevPrimary
        ? await setBarcodePrimaryFlag(tx, w, prevPrimary.id, false, nowIso)
        : null
      const targetUpdated = await setBarcodePrimaryFlag(tx, w, existing.id, true, nowIso)
      if (!targetUpdated) {
        throw new AppError('VALIDATION_FAILED', 'admin.catalog.barcodeNotFound')
      }
      return { prevUpdated, targetUpdated }
    })

    const batchId = result.prevUpdated ? newIdFrom(deps) : undefined
    const entries: AuditEntryInput[] = []
    if (result.prevUpdated && beforePrevAudit) {
      const prevEntry = buildEntityChangeEntry(SKU_UOM_BARCODE_AUDIT_SPEC, {
        verb: 'updated',
        before: beforePrevAudit,
        after: await toSkuUomBarcodeAuditRow(tx, actor.tenantId, result.prevUpdated),
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
        batchId,
      })
      if (prevEntry) entries.push(prevEntry)
    }
    const targetEntry = buildEntityChangeEntry(SKU_UOM_BARCODE_AUDIT_SPEC, {
      verb: 'updated',
      before: beforeTargetAudit,
      after: await toSkuUomBarcodeAuditRow(tx, actor.tenantId, result.targetUpdated),
      actorUserId: actor.appUserId,
      occurredAt: nowIso,
      ...(batchId ? { batchId } : {}),
    })
    if (targetEntry) entries.push(targetEntry)

    if (entries.length > 0) {
      await appendAuditBatch(tx, entries, auditDepsFrom(deps, nowIso))
    }

    return result.targetUpdated
  })
}

export async function checkBarcode(
  actor: CatalogActor,
  rawInput: unknown,
): Promise<BarcodeCheckResult> {
  requireCatalogView(actor)
  const parsed = parseOrThrow(checkBarcodeSchema, rawInput, 'Invalid barcode input')
  const barcode = parsed.barcode
  const key = barcodeKey(barcode)

  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const holder = await findBarcodeHolderByKey(tx, actor.tenantId, key)
    return {
      barcode,
      barcodeKey: key,
      status: holder ? 'TAKEN' : 'FREE',
      holder: holder
        ? {
            productName: holder.productName,
            variantLabel: holder.variantLabel,
            uomCode: holder.uomCode,
            productIsActive: holder.productIsActive,
            sameSkuUom: holder.skuUomId === parsed.skuUomId,
          }
        : null,
      warnings: barcodeWarnings(barcode),
    }
  })
}
