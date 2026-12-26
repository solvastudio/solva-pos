import '@tanstack/react-start/server-only'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import type { MasterWriter } from '~/modules/sync/public'
import type { TenantTx } from '~/server/db'
import { chunkArray } from './chunk'
import { modifierOutletBlock } from './schema-fnb'

export interface ModifierOutletBlockRow {
  id: string
  outletId: string
  modifierId: string
}

/** Active "unavailable at outlet" rows for the given options. */
export async function listActiveBlocksByModifierIds(
  tx: TenantTx,
  tenantId: string,
  modifierIds: readonly string[],
): Promise<ModifierOutletBlockRow[]> {
  if (modifierIds.length === 0) return []
  const out: ModifierOutletBlockRow[] = []
  for (const batch of chunkArray(modifierIds)) {
    const rows = await tx
      .select({
        id: modifierOutletBlock.id,
        outletId: modifierOutletBlock.outletId,
        modifierId: modifierOutletBlock.modifierId,
      })
      .from(modifierOutletBlock)
      .where(
        and(
          eq(modifierOutletBlock.tenantId, tenantId),
          inArray(modifierOutletBlock.modifierId, batch),
          isNull(modifierOutletBlock.deletedAt),
        ),
      )
    out.push(...rows)
  }
  return out
}

/** Inserts or revives the block row of (outlet, option). */
export async function upsertModifierOutletBlockRow(
  tx: TenantTx,
  w: MasterWriter,
  input: { id: string; outletId: string; modifierId: string; nowIso: string },
): Promise<{ id: string }> {
  const rows = await tx
    .insert(modifierOutletBlock)
    .values({
      id: input.id,
      tenantId: w.tenantId,
      outletId: input.outletId,
      modifierId: input.modifierId,
      version: w.version,
      createdAt: input.nowIso,
      updatedAt: input.nowIso,
      createdBy: w.actorUserId,
      updatedBy: w.actorUserId,
    })
    .onConflictDoUpdate({
      target: [modifierOutletBlock.outletId, modifierOutletBlock.modifierId],
      set: {
        deletedAt: null,
        version: w.version,
        updatedAt: input.nowIso,
        updatedBy: w.actorUserId,
      },
    })
    .returning({ id: modifierOutletBlock.id })
  return rows[0]!
}

/** Tombstones the given block rows (the option becomes available again at those outlets). */
export async function tombstoneModifierOutletBlockRows(
  tx: TenantTx,
  w: MasterWriter,
  ids: readonly string[],
  nowIso: string,
): Promise<void> {
  if (ids.length === 0) return
  await tx
    .update(modifierOutletBlock)
    .set({ deletedAt: nowIso, version: w.version, updatedAt: nowIso, updatedBy: w.actorUserId })
    .where(
      and(eq(modifierOutletBlock.tenantId, w.tenantId), inArray(modifierOutletBlock.id, [...ids])),
    )
}
