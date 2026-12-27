import '@tanstack/react-start/server-only'
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import type { MasterWriter } from '~/modules/sync/public'
import type { NoTenantTx, TenantTx } from '~/server/db'
import { OWNER_ROLE_CODE } from '../domain/default-roles'
import { usernameStem } from '../domain/username'
import { lower } from './repo-utils'
import { appUser, outlet, role, userOutlet } from './schema'

export interface AppUserDetailRow {
  id: string
  tenantId: string
  authUserId: string | null
  displayName: string
  username: string | null
  isActive: boolean
  membershipStatus: string
  deletedAt: string | null
}

export async function findAppUserById(
  tx: TenantTx,
  tenantId: string,
  appUserId: string,
): Promise<AppUserDetailRow | null> {
  const rows = await tx
    .select({
      id: appUser.id,
      tenantId: appUser.tenantId,
      authUserId: appUser.authUserId,
      displayName: appUser.displayName,
      username: appUser.username,
      isActive: appUser.isActive,
      membershipStatus: appUser.membershipStatus,
      deletedAt: appUser.deletedAt,
    })
    .from(appUser)
    .where(and(eq(appUser.tenantId, tenantId), eq(appUser.id, appUserId)))
    .limit(1)

  const row = rows[0]
  if (!row) return null
  return {
    ...row,
    id: lower(row.id),
    tenantId: lower(row.tenantId),
  }
}

export async function findNonDeletedAppUserByAuthUserId(
  tx: TenantTx,
  tenantId: string,
  authUserId: string,
): Promise<AppUserDetailRow | null> {
  const rows = await tx
    .select({
      id: appUser.id,
      tenantId: appUser.tenantId,
      authUserId: appUser.authUserId,
      displayName: appUser.displayName,
      username: appUser.username,
      isActive: appUser.isActive,
      membershipStatus: appUser.membershipStatus,
      deletedAt: appUser.deletedAt,
    })
    .from(appUser)
    .where(
      and(
        eq(appUser.tenantId, tenantId),
        eq(appUser.authUserId, authUserId),
        isNull(appUser.deletedAt),
      ),
    )
    .limit(1)

  const row = rows[0]
  if (!row) return null
  return {
    ...row,
    id: lower(row.id),
    tenantId: lower(row.tenantId),
  }
}

export async function existsActiveDisplayName(
  tx: TenantTx,
  tenantId: string,
  displayName: string,
  excludeAppUserId?: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: appUser.id })
    .from(appUser)
    .where(
      and(
        eq(appUser.tenantId, tenantId),
        eq(appUser.displayName, displayName),
        isNull(appUser.deletedAt),
        eq(appUser.isActive, true),
        ...(excludeAppUserId ? [ne(appUser.id, excludeAppUserId)] : []),
      ),
    )
    .limit(1)
  return rows.length > 0
}

/** True when another active member of the tenant already signs in with this username. */
export async function existsActiveUsername(
  tx: TenantTx,
  tenantId: string,
  username: string,
  exceptAppUserId?: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: appUser.id })
    .from(appUser)
    .where(
      and(
        eq(appUser.tenantId, tenantId),
        eq(appUser.username, username),
        eq(appUser.isActive, true),
        isNull(appUser.deletedAt),
        exceptAppUserId ? ne(appUser.id, exceptAppUserId) : undefined,
      ),
    )
    .limit(1)
  return rows.length > 0
}

/** First free username derived from a display name: `juan`, `juan2`, `juan3`, ... */
export async function nextFreeUsername(
  tx: TenantTx,
  tenantId: string,
  displayName: string,
): Promise<string> {
  const stem = usernameStem(displayName)
  let candidate = stem
  for (let n = 2; await existsActiveUsername(tx, tenantId, candidate); n += 1) {
    candidate = `${stem}${n}`
  }
  return candidate
}

export async function findTenantRoleById(
  tx: TenantTx,
  tenantId: string,
  roleId: string,
): Promise<{ id: string; code: string } | null> {
  const rows = await tx
    .select({ id: role.id, code: role.code })
    .from(role)
    .where(and(eq(role.tenantId, tenantId), eq(role.id, roleId), isNull(role.deletedAt)))
    .limit(1)
  const row = rows[0]
  if (!row) return null
  return { id: lower(row.id), code: row.code }
}

export async function countValidTenantOutlets(
  tx: TenantTx,
  tenantId: string,
  outletIds: readonly string[],
): Promise<number> {
  if (outletIds.length === 0) return 0
  const rows = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(outlet)
    .where(
      and(
        eq(outlet.tenantId, tenantId),
        inArray(outlet.id, [...outletIds]),
        isNull(outlet.deletedAt),
      ),
    )
  return Number(rows[0]?.n ?? 0)
}

export async function insertPendingAppUserRow(
  tx: TenantTx,
  writer: MasterWriter,
  params: { id: string; displayName: string; username: string; nowIso: string },
): Promise<void> {
  await tx.insert(appUser).values({
    tenantId: writer.tenantId,
    id: params.id,
    authUserId: null,
    displayName: params.displayName,
    username: params.username,
    isActive: true,
    membershipStatus: 'PENDING',
    version: writer.version,
    createdAt: params.nowIso,
    updatedAt: params.nowIso,
    createdBy: writer.actorUserId,
    updatedBy: writer.actorUserId,
  })
}

export async function insertUserOutletRows(
  tx: TenantTx,
  writer: MasterWriter,
  rows: ReadonlyArray<{ id: string; userId: string; outletId: string | null; roleId: string }>,
  nowIso: string,
): Promise<void> {
  if (rows.length === 0) return
  await tx.insert(userOutlet).values(
    rows.map((r) => ({
      tenantId: writer.tenantId,
      id: r.id,
      userId: r.userId,
      outletId: r.outletId,
      roleId: r.roleId,
      version: writer.version,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: writer.actorUserId,
      updatedBy: writer.actorUserId,
    })),
  )
}

export async function bumpAppUserVersion(
  tx: TenantTx,
  writer: MasterWriter,
  appUserId: string,
  nowIso: string,
): Promise<void> {
  await tx
    .update(appUser)
    .set({
      version: writer.version,
      updatedAt: nowIso,
      updatedBy: writer.actorUserId,
    })
    .where(
      and(
        eq(appUser.tenantId, writer.tenantId),
        eq(appUser.id, appUserId),
        isNull(appUser.deletedAt),
      ),
    )
}

/** Caller bumps the row version in the same write (bumpAppUserVersion). */
export async function setAppUserUsername(
  tx: TenantTx,
  writer: MasterWriter,
  appUserId: string,
  username: string | null,
): Promise<void> {
  await tx
    .update(appUser)
    .set({ username })
    .where(and(eq(appUser.tenantId, writer.tenantId), eq(appUser.id, appUserId)))
}

/** Bumps the version of every live outlet assignment of a user so devices re-pull them. */
async function bumpUserOutletVersions(
  tx: TenantTx,
  writer: MasterWriter,
  appUserId: string,
  nowIso: string,
): Promise<void> {
  await tx
    .update(userOutlet)
    .set({
      version: writer.version,
      updatedAt: nowIso,
      updatedBy: writer.actorUserId,
    })
    .where(
      and(
        eq(userOutlet.tenantId, writer.tenantId),
        eq(userOutlet.userId, appUserId),
        isNull(userOutlet.deletedAt),
      ),
    )
}

export async function bumpUserAndOutletsVersion(
  tx: TenantTx,
  writer: MasterWriter,
  appUserId: string,
  nowIso: string,
): Promise<void> {
  await bumpAppUserVersion(tx, writer, appUserId, nowIso)
  await bumpUserOutletVersions(tx, writer, appUserId, nowIso)
}

export async function activateAppUserRow(
  tx: TenantTx,
  writer: MasterWriter,
  appUserId: string,
  authUserId: string,
  nowIso: string,
): Promise<void> {
  await tx
    .update(appUser)
    .set({
      authUserId,
      membershipStatus: 'ACTIVE',
      isActive: true,
      deletedAt: null,
      version: writer.version,
      updatedAt: nowIso,
      updatedBy: writer.actorUserId,
    })
    .where(and(eq(appUser.tenantId, writer.tenantId), eq(appUser.id, appUserId)))

  // Bump non-deleted outlet assignments so devices that polled while PENDING receive them.
  await bumpUserOutletVersions(tx, writer, appUserId, nowIso)
}

export async function softDeleteAppUserAndOutlets(
  tx: TenantTx,
  writer: MasterWriter,
  appUserId: string,
  nowIso: string,
): Promise<void> {
  await tx
    .update(userOutlet)
    .set({
      deletedAt: nowIso,
      version: writer.version,
      updatedAt: nowIso,
      updatedBy: writer.actorUserId,
    })
    .where(
      and(
        eq(userOutlet.tenantId, writer.tenantId),
        eq(userOutlet.userId, appUserId),
        isNull(userOutlet.deletedAt),
      ),
    )

  await tx
    .update(appUser)
    .set({
      isActive: false,
      deletedAt: nowIso,
      version: writer.version,
      updatedAt: nowIso,
      updatedBy: writer.actorUserId,
    })
    .where(and(eq(appUser.tenantId, writer.tenantId), eq(appUser.id, appUserId)))
}

/** Batch form of `softDeleteAppUserAndOutlets`: two UPDATE statements for any number of users. */
export async function softDeleteAppUsersAndOutlets(
  tx: TenantTx,
  writer: MasterWriter,
  appUserIds: readonly string[],
  nowIso: string,
): Promise<void> {
  if (appUserIds.length === 0) return
  const ids = [...appUserIds]
  await tx
    .update(userOutlet)
    .set({
      deletedAt: nowIso,
      version: writer.version,
      updatedAt: nowIso,
      updatedBy: writer.actorUserId,
    })
    .where(
      and(
        eq(userOutlet.tenantId, writer.tenantId),
        inArray(userOutlet.userId, ids),
        isNull(userOutlet.deletedAt),
      ),
    )

  await tx
    .update(appUser)
    .set({
      isActive: false,
      deletedAt: nowIso,
      version: writer.version,
      updatedAt: nowIso,
      updatedBy: writer.actorUserId,
    })
    .where(and(eq(appUser.tenantId, writer.tenantId), inArray(appUser.id, ids)))
}

export async function listUserOutletBindings(
  tx: TenantTx,
  tenantId: string,
  appUserIds: readonly string[],
): Promise<Array<{ userId: string; roleId: string; outletId: string | null }>> {
  if (appUserIds.length === 0) return []
  const rows = await tx
    .select({
      userId: userOutlet.userId,
      roleId: userOutlet.roleId,
      outletId: userOutlet.outletId,
    })
    .from(userOutlet)
    .where(
      and(
        eq(userOutlet.tenantId, tenantId),
        inArray(userOutlet.userId, [...appUserIds]),
        isNull(userOutlet.deletedAt),
      ),
    )

  return rows.map((r) => ({
    userId: lower(r.userId),
    roleId: lower(r.roleId),
    outletId: r.outletId ? lower(r.outletId) : null,
  }))
}

export async function countActiveOwnersExcluding(
  tx: TenantTx,
  tenantId: string,
  excludeAppUserId: string,
): Promise<number> {
  const rows = await tx
    .select({ n: sql<number>`count(DISTINCT ${appUser.id})::int` })
    .from(appUser)
    .innerJoin(
      userOutlet,
      and(
        eq(userOutlet.tenantId, appUser.tenantId),
        eq(userOutlet.userId, appUser.id),
        isNull(userOutlet.deletedAt),
      ),
    )
    .innerJoin(
      role,
      and(eq(role.tenantId, userOutlet.tenantId), eq(role.id, userOutlet.roleId), isNull(role.deletedAt)),
    )
    .where(
      and(
        eq(appUser.tenantId, tenantId),
        eq(appUser.isActive, true),
        eq(appUser.membershipStatus, 'ACTIVE'),
        isNull(appUser.deletedAt),
        eq(role.code, OWNER_ROLE_CODE),
        ne(appUser.id, excludeAppUserId),
      ),
    )
  return Number(rows[0]?.n ?? 0)
}

export async function listOrphanPendingAppUsers(
  tx: TenantTx,
  tenantId: string,
): Promise<string[]> {
  const res = await tx.execute(
    sql`SELECT au.id
        FROM app_user au
        WHERE au.tenant_id = ${tenantId}::uuid
          AND au.membership_status = 'PENDING'
          AND au.deleted_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM member_code mc
            WHERE mc.tenant_id = au.tenant_id
              AND mc.app_user_id = au.id
          )`,
  )
  return res.rows.map((r) => lower((r as { id: unknown }).id))
}

export async function listActiveTenantIds(tx: NoTenantTx | TenantTx): Promise<string[]> {
  const res = await tx.execute(sql`SELECT id FROM list_active_tenants()`)
  return res.rows.map((r) => lower((r as { id: unknown }).id))
}

export async function getAppUserDisplayName(
  tx: TenantTx,
  tenantId: string,
  userId: string,
): Promise<string | null> {
  const rows = await tx
    .select({ displayName: appUser.displayName })
    .from(appUser)
    .where(and(eq(appUser.tenantId, tenantId), eq(appUser.id, userId)))
    .limit(1)
  return rows[0]?.displayName ?? null
}
