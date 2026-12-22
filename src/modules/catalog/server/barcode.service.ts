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
import { advanceBarcodeSequence, reserveNextBarcodeSequence } from './barcode-sequence.repo'
import {
  countActiveBarcodes,
  findActiveBarcodeById,
  findBarcodeHolderByKey,
  insertBarcodeRow,
  listActiveBarcodesByKeys,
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

/** Internal sequence numbers checked per query, and the most numbers one generation may skip. */
const BARCODE_SCAN_WINDOW = 20
const BARCODE_MAX_SKIPPED = 1000

/**
 * The next `count` internal EAN-13 codes whose keys no active barcode holds and that are not in `reservedKeys`
 * (BR-CAT-027), or null after more than BARCODE_MAX_SKIPPED taken numbers in a row.
 * Reserves one number (which locks the tenant sequence), checks consecutive candidates window by window, then
 * moves the sequence forward to the last one handed out, so it never goes back.
 */
export async function allocateFreeInternalBarcodes(
  tx: TenantTx,
  tenantId: string,
  count: number,
  reservedKeys: ReadonlySet<string> = new Set(),
): Promise<string[] | null> {
  const out: string[] = []
  if (count <= 0) return out
  let next = await reserveNextBarcodeSequence(tx, tenantId)
  let last = next
  let skipped = 0
  while (out.length < count) {
    const size = Math.max(BARCODE_SCAN_WINDOW, count - out.length)
    const candidates: string[] = []
    for (let i = 0; i < size; i += 1) {
      try {
        candidates.push(buildInternalEan13(next + i))
      } catch {
        break // past the largest 10-digit sequence
      }
    }
    if (candidates.length === 0) return null
    const taken = new Set(
      (await listActiveBarcodesByKeys(tx, tenantId, candidates.map(barcodeKey))).map((r) => r.barcodeKey),
    )
    for (let i = 0; i < candidates.length && out.length < count; i += 1) {
      const code = candidates[i]!
      const key = barcodeKey(code)
      if (taken.has(key) || reservedKeys.has(key)) {
        skipped += 1
        if (skipped > BARCODE_MAX_SKIPPED) return null
        continue
      }
      skipped = 0
      out.push(code)
      last = next + i
    }
    next += candidates.length
  }
  await advanceBarcodeSequence(tx, tenantId, last)
  return out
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

      const code = (await allocateFreeInternalBarcodes(tx, actor.tenantId, 1))?.[0] ?? null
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
