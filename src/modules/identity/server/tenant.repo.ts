import '@tanstack/react-start/server-only'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { MasterWriter } from '~/modules/sync/public'
import type { NoTenantTx, TenantTx } from '~/server/db'
import {
  FNB_ONLY_ROLE_CODES,
  parseBusinessType,
  type BusinessType,
} from '../domain/business-type'
import { OWNER_ROLE_CODE, ROLE_DEFAULTS } from '../domain/default-roles'
import { usernameStem } from '../domain/username'
import { organization, session } from './auth-schema'
import {
  appUser,
  cashMaster,
  paymentMethod,
  role,
  rolePermission,
  tenant,
  userOutlet,
} from './schema'

export type TenantLifecycleStatus = 'ACTIVE' | 'SUSPENDED' | 'CLOSED'

export interface PlatformTenantSummaryRow {
  id: string
  name: string
  slug: string
  status: TenantLifecycleStatus
  businessType: BusinessType
  createdAt: string
}

export interface TenantDetailRow {
  id: string
  name: string
  slug: string
  status: TenantLifecycleStatus
  businessType: BusinessType
  authOrgId: string | null
  createdAt: string
}

export interface TenantMemberOverviewRow {
  id: string
  displayName: string
  membershipStatus: string
  isActive: boolean
  hasAuthAccount: boolean
  roleCodes: string[]
}

export async function insertTenantAndSyncRows(
  tx: TenantTx,
  params: { id: string; name: string; slug: string; businessType: BusinessType; nowIso: string },
): Promise<void> {
  await tx.insert(tenant).values({
    id: params.id,
    name: params.name,
    slug: params.slug,
    status: 'ACTIVE',
    businessType: params.businessType,
    defaultLocale: 'id-ID',
    currency: 'IDR',
    version: 1,
    createdAt: params.nowIso,
    updatedAt: params.nowIso,
  })

  await tx.execute(
    sql`INSERT INTO tenant_sync (tenant_id, version, tombstone_floor_version, updated_at)
        VALUES (${params.id}, 0, 0, ${params.nowIso}::timestamptz)`,
  )
}

type RoleInsertRow = typeof role.$inferInsert & { id: string }
type RolePermissionInsertRow = typeof rolePermission.$inferInsert

function buildDefaultRoleRows(
  def: (typeof ROLE_DEFAULTS)[number],
  writer: MasterWriter,
  newId: () => string,
  nowIso: string,
): { role: RoleInsertRow; permissions: RolePermissionInsertRow[] } {
  const roleId = newId()
  return {
    role: {
      tenantId: writer.tenantId,
      id: roleId,
      code: def.code,
      name: def.name,
      isSystem: true,
      discountLimitPct: def.discountLimitPct,
      version: writer.version,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: null,
      updatedBy: null,
    },
    permissions: def.permissions.map((perm) => ({
      tenantId: writer.tenantId,
      id: newId(),
      roleId,
      permissionCode: perm,
      version: writer.version,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: null,
      updatedBy: null,
    })),
  }
}

/**
 * Creates the default F&B-only roles (WAITER) that a RETAIL tenant was seeded without. A role that
 * already exists with the same code (default or custom) is left untouched, so this is idempotent.
 */
export async function ensureFnbDefaultRoles(
  tx: TenantTx,
  writer: MasterWriter,
  params: { newId: () => string; nowIso: string },
): Promise<void> {
  for (const def of ROLE_DEFAULTS) {
    if (!FNB_ONLY_ROLE_CODES.includes(def.code)) continue
    const existing = await tx
      .select({ id: role.id })
      .from(role)
      .where(
        and(eq(role.tenantId, writer.tenantId), eq(role.code, def.code), isNull(role.deletedAt)),
      )
      .limit(1)
    if (existing.length > 0) continue
    const built = buildDefaultRoleRows(def, writer, params.newId, params.nowIso)
    await tx.insert(role).values(built.role)
    await tx.insert(rolePermission).values(built.permissions)
  }
}

export async function seedDefaultTenantMasterRows(
  tx: TenantTx,
  writer: MasterWriter,
  params: {
    newId: () => string
    ownerAppUserId: string
    ownerDisplayName: string
    businessType: BusinessType
    nowIso: string
  },
): Promise<{ ownerRoleId: string }> {
  let ownerRoleId = ''
  const roleRows: RoleInsertRow[] = []
  const rolePermRows: RolePermissionInsertRow[] = []

  for (const def of ROLE_DEFAULTS) {
    if (params.businessType === 'RETAIL' && FNB_ONLY_ROLE_CODES.includes(def.code)) {
      continue
    }
    const built = buildDefaultRoleRows(def, writer, params.newId, params.nowIso)
    if (def.code === OWNER_ROLE_CODE) {
      ownerRoleId = built.role.id
    }
    roleRows.push(built.role)
    rolePermRows.push(...built.permissions)
  }

  await tx.insert(role).values(roleRows)
  await tx.insert(rolePermission).values(rolePermRows)

  await tx.insert(paymentMethod).values({
    tenantId: writer.tenantId,
    id: params.newId(),
    code: 'CASH',
    name: 'Tunai',
    kind: 'CASH',
    requiresReference: false,
    sortOrder: 0,
    isActive: true,
    version: writer.version,
    createdAt: params.nowIso,
    updatedAt: params.nowIso,
    createdBy: null,
    updatedBy: null,
  })

  await tx.insert(appUser).values({
    tenantId: writer.tenantId,
    id: params.ownerAppUserId,
    authUserId: null,
    displayName: params.ownerDisplayName,
    username: usernameStem(params.ownerDisplayName),
    isActive: true,
    membershipStatus: 'PENDING',
    version: writer.version,
    createdAt: params.nowIso,
    updatedAt: params.nowIso,
    createdBy: null,
    updatedBy: null,
  })

  await tx.insert(userOutlet).values({
    tenantId: writer.tenantId,
    id: params.newId(),
    userId: params.ownerAppUserId,
    outletId: null,
    roleId: ownerRoleId,
    version: writer.version,
    createdAt: params.nowIso,
    updatedAt: params.nowIso,
    createdBy: null,
    updatedBy: null,
  })

  return { ownerRoleId }
}

export async function insertOrganizationAndLinkTenant(
  tx: TenantTx,
  params: { tenantId: string; orgId: string; name: string; slug: string; now: Date },
): Promise<void> {
  await tx.insert(organization).values({
    id: params.orgId,
    name: params.name,
    slug: params.slug,
    createdAt: params.now,
  })

  await tx
    .update(tenant)
    .set({ authOrgId: params.orgId })
    .where(eq(tenant.id, params.tenantId))
}

export async function findTenantDetailRow(
  tx: TenantTx,
  tenantId: string,
): Promise<TenantDetailRow | null> {
  const rows = await tx
    .select({
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      status: tenant.status,
      businessType: tenant.businessType,
      authOrgId: tenant.authOrgId,
      createdAt: tenant.createdAt,
    })
    .from(tenant)
    .where(eq(tenant.id, tenantId))
    .limit(1)

  const row = rows[0]
  if (!row) return null
  return {
    id: String(row.id).toLowerCase(),
    name: row.name,
    slug: row.slug,
    status: row.status as TenantLifecycleStatus,
    businessType: parseBusinessType(row.businessType),
    authOrgId: row.authOrgId,
    createdAt: row.createdAt,
  }
}

/** Business type of the tenant, read live (never cached); `null` when the row is not visible. */
export async function findTenantBusinessType(
  tx: TenantTx,
  tenantId: string,
): Promise<BusinessType | null> {
  const rows = await tx
    .select({ businessType: tenant.businessType })
    .from(tenant)
    .where(eq(tenant.id, tenantId))
    .limit(1)
  const row = rows[0]
  return row ? parseBusinessType(row.businessType) : null
}

export async function updateTenantStatusRow(
  tx: TenantTx,
  writer: MasterWriter,
  nextStatus: TenantLifecycleStatus,
  nowIso: string,
): Promise<void> {
  await tx
    .update(tenant)
    .set({
      status: nextStatus,
      version: writer.version,
      updatedAt: nowIso,
    })
    .where(eq(tenant.id, writer.tenantId))
}

export async function updateTenantNameRow(
  tx: TenantTx,
  writer: MasterWriter,
  nextName: string,
  nowIso: string,
): Promise<void> {
  await tx
    .update(tenant)
    .set({
      name: nextName,
      version: writer.version,
      updatedAt: nowIso,
    })
    .where(eq(tenant.id, writer.tenantId))
}

export async function updateTenantBusinessTypeRow(
  tx: TenantTx,
  writer: MasterWriter,
  nextType: BusinessType,
  nowIso: string,
): Promise<void> {
  await tx
    .update(tenant)
    .set({
      businessType: nextType,
      version: writer.version,
      updatedAt: nowIso,
    })
    .where(eq(tenant.id, writer.tenantId))
}

/** Registers of kind WAITER that are still ACTIVE; they must be deactivated before a move to RETAIL. */
export async function countActiveWaiterRegisters(
  tx: TenantTx,
  tenantId: string,
): Promise<number> {
  const rows = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(cashMaster)
    .where(
      and(
        eq(cashMaster.tenantId, tenantId),
        eq(cashMaster.registerType, 'WAITER'),
        eq(cashMaster.status, 'ACTIVE'),
        isNull(cashMaster.deletedAt),
      ),
    )
  return Number(rows[0]?.n ?? 0)
}

export async function deleteAllOrgSessions(tx: TenantTx, authOrgId: string): Promise<void> {
  await tx.delete(session).where(eq(session.activeOrganizationId, authOrgId))
}

export async function listTenantsViaDefiner(
  tx: NoTenantTx,
): Promise<PlatformTenantSummaryRow[]> {
  const res = await tx.execute(
    sql`SELECT id, name, slug, status, business_type, created_at FROM list_tenants_for_platform()`,
  )
  return res.rows.map((r) => {
    const row = r as Record<string, unknown>
    const createdAtRaw = row.created_at
    const createdAt =
      createdAtRaw instanceof Date ? createdAtRaw.toISOString() : String(createdAtRaw)
    return {
      id: String(row.id).toLowerCase(),
      name: String(row.name),
      slug: String(row.slug),
      status: String(row.status) as TenantLifecycleStatus,
      businessType: parseBusinessType(row.business_type),
      createdAt,
    }
  })
}

export async function listTenantMembersOverview(
  tx: TenantTx,
  tenantId: string,
): Promise<TenantMemberOverviewRow[]> {
  const users = await tx
    .select({
      id: appUser.id,
      displayName: appUser.displayName,
      membershipStatus: appUser.membershipStatus,
      isActive: appUser.isActive,
      authUserId: appUser.authUserId,
    })
    .from(appUser)
    .where(and(eq(appUser.tenantId, tenantId), isNull(appUser.deletedAt)))

  const roleBindings = await tx
    .select({
      userId: userOutlet.userId,
      roleCode: role.code,
    })
    .from(userOutlet)
    .innerJoin(
      role,
      and(eq(role.tenantId, userOutlet.tenantId), eq(role.id, userOutlet.roleId), isNull(role.deletedAt)),
    )
    .where(and(eq(userOutlet.tenantId, tenantId), isNull(userOutlet.deletedAt)))

  const roleMap = new Map<string, Set<string>>()
  for (const rb of roleBindings) {
    const uid = String(rb.userId).toLowerCase()
    let set = roleMap.get(uid)
    if (!set) {
      set = new Set<string>()
      roleMap.set(uid, set)
    }
    set.add(rb.roleCode)
  }

  return users.map((u) => {
    const uid = String(u.id).toLowerCase()
    return {
      id: uid,
      displayName: u.displayName,
      membershipStatus: u.membershipStatus,
      isActive: u.isActive,
      hasAuthAccount: Boolean(u.authUserId),
      roleCodes: [...(roleMap.get(uid) ?? [])].sort(),
    }
  })
}
