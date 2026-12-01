import '@tanstack/react-start/server-only'
import { and, desc, eq, isNull, sql } from 'drizzle-orm'
import type { TenantTx } from '~/server/db'
import { lower } from './repo-utils'
import { memberCode } from './schema'

/** Row-level queries for `member_code`. User, role and outlet queries live in `app-user.repo.ts`. */

export type MemberCodeKind = 'INVITE' | 'RESET'
export type MemberCodeRevokeReason = 'CANCELED' | 'REPLACED'

export interface PendingInviteQueryRow {
  appUserId: string
  displayName: string
  codeId: string
  email: string
  issuedBy: string | null
  createdAt: string
  expiresAt: string
}

export interface ClaimedMemberCodeRow {
  id: string
  appUserId: string
  email: string
  issuedBy: string | null
}

export async function revokeActiveMemberCodes(
  tx: TenantTx,
  tenantId: string,
  appUserId: string,
  reason: MemberCodeRevokeReason,
  nowIso: string,
  kind?: MemberCodeKind,
): Promise<void> {
  await tx
    .update(memberCode)
    .set({
      revokedAt: nowIso,
      revokeReason: reason,
    })
    .where(
      and(
        eq(memberCode.tenantId, tenantId),
        eq(memberCode.appUserId, appUserId),
        ...(kind ? [eq(memberCode.kind, kind)] : []),
        isNull(memberCode.usedAt),
        isNull(memberCode.revokedAt),
      ),
    )
}

export async function insertMemberCodeRow(
  tx: TenantTx,
  params: {
    id: string
    tenantId: string
    appUserId: string
    kind: MemberCodeKind
    email: string
    codeHash: Buffer
    expiresAt: string
    issuedBy: string | null
    createdAt: string
  },
): Promise<void> {
  await tx.insert(memberCode).values({
    id: params.id,
    tenantId: params.tenantId,
    appUserId: params.appUserId,
    kind: params.kind,
    email: params.email,
    codeHash: params.codeHash,
    expiresAt: params.expiresAt,
    issuedBy: params.issuedBy,
    createdAt: params.createdAt,
  })
}

export async function lockLatestInviteCodeForUser(
  tx: TenantTx,
  tenantId: string,
  appUserId: string,
): Promise<{
  id: string
  email: string
  usedAt: string | null
  revokedAt: string | null
  expiresAt: string
} | null> {
  const res = await tx.execute(
    sql`SELECT id, email::text AS email, used_at, revoked_at, expires_at
        FROM member_code
        WHERE tenant_id = ${tenantId}::uuid
          AND app_user_id = ${appUserId}::uuid
          AND kind = 'INVITE'
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE`,
  )
  const row = res.rows[0] as
    | {
        id: unknown
        email: unknown
        used_at: unknown
        revoked_at: unknown
        expires_at: unknown
      }
    | undefined
  if (!row) return null
  return {
    id: lower(row.id),
    email: lower(row.email),
    usedAt: row.used_at ? String(row.used_at) : null,
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    expiresAt: String(row.expires_at),
  }
}

export async function listPendingInviteRows(
  tx: TenantTx,
  tenantId: string,
): Promise<PendingInviteQueryRow[]> {
  const res = await tx.execute(
    sql`SELECT
          au.id AS app_user_id,
          au.display_name,
          mc.id AS code_id,
          mc.email::text AS email,
          mc.issued_by,
          mc.created_at,
          mc.expires_at
        FROM app_user au
        CROSS JOIN LATERAL (
          SELECT id, email, issued_by, created_at, expires_at, used_at, revoked_at
          FROM member_code
          WHERE tenant_id = au.tenant_id
            AND app_user_id = au.id
            AND kind = 'INVITE'
          ORDER BY created_at DESC
          LIMIT 1
        ) mc
        WHERE au.tenant_id = ${tenantId}::uuid
          AND au.membership_status = 'PENDING'
          AND au.deleted_at IS NULL
          AND mc.used_at IS NULL
          AND mc.revoked_at IS NULL
        ORDER BY mc.created_at DESC`,
  )

  return res.rows.map((r) => {
    const row = r as Record<string, unknown>
    return {
      appUserId: lower(row.app_user_id),
      displayName: String(row.display_name),
      codeId: lower(row.code_id),
      email: lower(row.email),
      issuedBy: row.issued_by ? lower(row.issued_by) : null,
      createdAt: String(row.created_at),
      expiresAt: String(row.expires_at),
    }
  })
}

export async function findActiveInviteEmailForUser(
  tx: TenantTx,
  tenantId: string,
  appUserId: string,
): Promise<string | null> {
  const rows = await tx
    .select({ email: memberCode.email })
    .from(memberCode)
    .where(
      and(
        eq(memberCode.tenantId, tenantId),
        eq(memberCode.appUserId, appUserId),
        eq(memberCode.kind, 'INVITE'),
        isNull(memberCode.usedAt),
        isNull(memberCode.revokedAt),
      ),
    )
    .orderBy(desc(memberCode.createdAt))
    .limit(1)
  return rows[0] ? rows[0].email.toLowerCase() : null
}

export async function atomicClaimMemberCode(
  tx: TenantTx,
  tenantId: string,
  codeHash: Buffer,
  kind: MemberCodeKind,
  email: string,
  nowIso: string,
): Promise<ClaimedMemberCodeRow | null> {
  const res = await tx.execute(
    sql`UPDATE member_code
        SET used_at = ${nowIso}::timestamptz
        WHERE tenant_id = ${tenantId}::uuid
          AND code_hash = ${codeHash}
          AND kind = ${kind}
          AND used_at IS NULL
          AND revoked_at IS NULL
          AND expires_at > ${nowIso}::timestamptz
          AND email = ${email}::citext
        RETURNING id, app_user_id, email::text AS email, issued_by`,
  )

  const row = res.rows[0] as Record<string, unknown> | undefined
  if (!row) return null
  return {
    id: lower(row.id),
    appUserId: lower(row.app_user_id),
    email: lower(row.email),
    issuedBy: row.issued_by ? lower(row.issued_by) : null,
  }
}

export async function updateMemberCodeRedeemedAuthUser(
  tx: TenantTx,
  tenantId: string,
  codeId: string,
  authUserId: string,
): Promise<void> {
  await tx
    .update(memberCode)
    .set({ redeemedAuthUserId: authUserId })
    .where(and(eq(memberCode.tenantId, tenantId), eq(memberCode.id, codeId)))
}

export async function callAuthAccountMembershipCount(
  tx: TenantTx,
  authUserId: string,
): Promise<number> {
  const res = await tx.execute(
    sql`SELECT auth_account_membership_count(${authUserId}) AS cnt`,
  )
  const raw = (res.rows[0] as { cnt?: unknown } | undefined)?.cnt
  return Number(raw ?? 0)
}

export async function deleteSettledOrOldMemberCodes(
  tx: TenantTx,
  tenantId: string,
  cutoffIso: string,
): Promise<number> {
  const res = await tx.execute(
    sql`DELETE FROM member_code
        WHERE tenant_id = ${tenantId}::uuid
          AND COALESCE(used_at, revoked_at, expires_at) < ${cutoffIso}::timestamptz
        RETURNING id`,
  )
  return res.rows.length
}
