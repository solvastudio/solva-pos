import '@tanstack/react-start/server-only'
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import type { TenantTx } from '~/server/db'
import { chunkArray } from './chunk'
import { unknownBarcode } from './schema'

export interface UnknownBarcodeReport {
  barcode: string
  barcodeKey: string
  count: number
}

/**
 * Upserts reports for one outlet (BR-CAT-031): adds to scan_count, keeps the latest
 * barcode text and server time, and reopens IGNORED/RESOLVED rows.
 */
export async function upsertUnknownBarcodeReports(
  tx: TenantTx,
  params: {
    tenantId: string
    outletId: string
    reports: readonly UnknownBarcodeReport[]
    nowIso: string
    newId: () => string
  },
): Promise<number> {
  if (params.reports.length === 0) return 0
  let written = 0
  for (const batch of chunkArray(params.reports)) {
    const rows = await tx
      .insert(unknownBarcode)
      .values(
        batch.map((r) => ({
          id: params.newId(),
          tenantId: params.tenantId,
          outletId: params.outletId,
          barcode: r.barcode,
          barcodeKey: r.barcodeKey,
          scanCount: r.count,
          firstSeenAt: params.nowIso,
          lastSeenAt: params.nowIso,
          status: 'OPEN',
          createdAt: params.nowIso,
          updatedAt: params.nowIso,
        })),
      )
      .onConflictDoUpdate({
        target: [unknownBarcode.tenantId, unknownBarcode.outletId, unknownBarcode.barcodeKey],
        set: {
          scanCount: sql`${unknownBarcode.scanCount} + excluded.scan_count`,
          barcode: sql`excluded.barcode`,
          lastSeenAt: sql`excluded.last_seen_at`,
          status: 'OPEN',
          statusChangedAt: sql`CASE WHEN ${unknownBarcode.status} <> 'OPEN' THEN excluded.last_seen_at ELSE ${unknownBarcode.statusChangedAt} END`,
          statusChangedBy: sql`CASE WHEN ${unknownBarcode.status} <> 'OPEN' THEN NULL ELSE ${unknownBarcode.statusChangedBy} END`,
          updatedAt: sql`excluded.updated_at`,
        },
      })
      .returning({ id: unknownBarcode.id })
    written += rows.length
  }
  return written
}

/** Marks reports of these barcode keys RESOLVED in every outlet (barcode now registered). */
export async function markUnknownBarcodesResolved(
  tx: TenantTx,
  tenantId: string,
  barcodeKeys: readonly string[],
  nowIso: string,
): Promise<void> {
  if (barcodeKeys.length === 0) return
  for (const batch of chunkArray(barcodeKeys)) {
    await tx
      .update(unknownBarcode)
      .set({ status: 'RESOLVED', statusChangedAt: nowIso, statusChangedBy: null, updatedAt: nowIso })
      .where(
        and(
          eq(unknownBarcode.tenantId, tenantId),
          inArray(unknownBarcode.barcodeKey, batch),
          ne(unknownBarcode.status, 'RESOLVED'),
        ),
      )
  }
}

const viewSelect = {
  id: unknownBarcode.id,
  outletId: unknownBarcode.outletId,
  barcode: unknownBarcode.barcode,
  barcodeKey: unknownBarcode.barcodeKey,
  scanCount: unknownBarcode.scanCount,
  firstSeenAt: unknownBarcode.firstSeenAt,
  lastSeenAt: unknownBarcode.lastSeenAt,
  status: unknownBarcode.status,
}

export type UnknownBarcodeRow = {
  id: string
  outletId: string
  barcode: string
  barcodeKey: string
  scanCount: number
  firstSeenAt: string
  lastSeenAt: string
  status: string
}

export async function listUnknownBarcodeRows(
  tx: TenantTx,
  tenantId: string,
  filter: { status: string; outletId?: string; outletIds?: readonly string[] },
  limit = 500,
): Promise<UnknownBarcodeRow[]> {
  if (filter.outletIds && filter.outletIds.length === 0) return []
  return tx
    .select(viewSelect)
    .from(unknownBarcode)
    .where(
      and(
        eq(unknownBarcode.tenantId, tenantId),
        eq(unknownBarcode.status, filter.status),
        ...(filter.outletId ? [eq(unknownBarcode.outletId, filter.outletId)] : []),
        ...(filter.outletIds ? [inArray(unknownBarcode.outletId, [...filter.outletIds])] : []),
      ),
    )
    .orderBy(desc(unknownBarcode.lastSeenAt), desc(unknownBarcode.id))
    .limit(limit)
}

export async function findUnknownBarcodeById(
  tx: TenantTx,
  tenantId: string,
  id: string,
): Promise<UnknownBarcodeRow | null> {
  const rows = await tx
    .select(viewSelect)
    .from(unknownBarcode)
    .where(and(eq(unknownBarcode.tenantId, tenantId), eq(unknownBarcode.id, id)))
    .limit(1)
  return rows[0] ?? null
}

/** OPEN -> IGNORED by an owner; returns false when the row is not OPEN any more. */
export async function ignoreUnknownBarcodeRow(
  tx: TenantTx,
  params: { tenantId: string; id: string; actorUserId: string | null; nowIso: string },
): Promise<boolean> {
  const rows = await tx
    .update(unknownBarcode)
    .set({
      status: 'IGNORED',
      statusChangedAt: params.nowIso,
      statusChangedBy: params.actorUserId,
      updatedAt: params.nowIso,
    })
    .where(
      and(
        eq(unknownBarcode.tenantId, params.tenantId),
        eq(unknownBarcode.id, params.id),
        eq(unknownBarcode.status, 'OPEN'),
      ),
    )
    .returning({ id: unknownBarcode.id })
  return rows.length > 0
}
