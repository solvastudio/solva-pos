import '@tanstack/react-start/server-only'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { ModifierSelectionType } from '~/lib/contracts'
import type { MasterWriter } from '~/modules/sync/public'
import type { TenantTx } from '~/server/db'
import { modifierGroup } from './schema-fnb'

export interface ModifierGroupRow {
  id: string
  name: string
  selectionType: ModifierSelectionType
  minSelect: number
  maxSelect: number | null
  isActive: boolean
  version: number
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

const modifierGroupSelect = {
  id: modifierGroup.id,
  name: modifierGroup.name,
  selectionType: modifierGroup.selectionType,
  minSelect: modifierGroup.minSelect,
  maxSelect: modifierGroup.maxSelect,
  isActive: modifierGroup.isActive,
  version: modifierGroup.version,
  deletedAt: modifierGroup.deletedAt,
  createdAt: modifierGroup.createdAt,
  updatedAt: modifierGroup.updatedAt,
}

export async function findModifierGroupById(
  tx: TenantTx,
  tenantId: string,
  id: string,
): Promise<ModifierGroupRow | null> {
  const rows = await tx
    .select(modifierGroupSelect)
    .from(modifierGroup)
    .where(and(eq(modifierGroup.tenantId, tenantId), eq(modifierGroup.id, id), isNull(modifierGroup.deletedAt)))
    .limit(1)
  const r = rows[0]
  return r ? { ...r, selectionType: r.selectionType as ModifierSelectionType } : null
}

export async function listModifierGroupsRows(
  tx: TenantTx,
  tenantId: string,
): Promise<ModifierGroupRow[]> {
  const rows = await tx
    .select(modifierGroupSelect)
    .from(modifierGroup)
    .where(and(eq(modifierGroup.tenantId, tenantId), isNull(modifierGroup.deletedAt)))
    .orderBy(asc(modifierGroup.name), asc(modifierGroup.id))
  return rows.map((r) => ({ ...r, selectionType: r.selectionType as ModifierSelectionType }))
}

export async function insertModifierGroupRow(
  tx: TenantTx,
  w: MasterWriter,
  input: {
    id: string
    name: string
    selectionType: ModifierSelectionType
    minSelect: number
    maxSelect: number | null
    isActive: boolean
    nowIso: string
  },
): Promise<ModifierGroupRow> {
  const rows = await tx
    .insert(modifierGroup)
    .values({
      id: input.id,
      tenantId: w.tenantId,
      name: input.name,
      selectionType: input.selectionType,
      minSelect: input.minSelect,
      maxSelect: input.maxSelect,
      isActive: input.isActive,
      version: w.version,
      createdAt: input.nowIso,
      updatedAt: input.nowIso,
      createdBy: w.actorUserId,
      updatedBy: w.actorUserId,
    })
    .returning(modifierGroupSelect)
  const r = rows[0]!
  return { ...r, selectionType: r.selectionType as ModifierSelectionType }
}

export async function updateModifierGroupRow(
  tx: TenantTx,
  w: MasterWriter,
  input: {
    id: string
    name: string
    selectionType: ModifierSelectionType
    minSelect: number
    maxSelect: number | null
    isActive: boolean
    nowIso: string
  },
): Promise<ModifierGroupRow> {
  const rows = await tx
    .update(modifierGroup)
    .set({
      name: input.name,
      selectionType: input.selectionType,
      minSelect: input.minSelect,
      maxSelect: input.maxSelect,
      isActive: input.isActive,
      version: w.version,
      updatedAt: input.nowIso,
      updatedBy: w.actorUserId,
    })
    .where(
      and(
        eq(modifierGroup.tenantId, w.tenantId),
        eq(modifierGroup.id, input.id),
        isNull(modifierGroup.deletedAt),
      ),
    )
    .returning(modifierGroupSelect)
  const r = rows[0]!
  return { ...r, selectionType: r.selectionType as ModifierSelectionType }
}

export async function tombstoneModifierGroupRow(
  tx: TenantTx,
  w: MasterWriter,
  id: string,
  nowIso: string,
): Promise<void> {
  await tx
    .update(modifierGroup)
    .set({
      deletedAt: nowIso,
      version: w.version,
      updatedAt: nowIso,
      updatedBy: w.actorUserId,
    })
    .where(
      and(
        eq(modifierGroup.tenantId, w.tenantId),
        eq(modifierGroup.id, id),
        isNull(modifierGroup.deletedAt),
      ),
    )
}
