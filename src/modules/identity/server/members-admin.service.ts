import '@tanstack/react-start/server-only'
import { appendAudit } from '~/modules/audit/public'
import { writeMaster } from '~/modules/sync/public'
import { withTenant, withTenantReadOnly } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { parseOrThrow } from '~/server/parse-or-throw'
import { nowIsoFrom } from '~/server/service-deps'
import { assignmentOutletKey } from '../domain/assignment-key'
import { OWNER_ROLE_CODE } from '../domain/default-roles'
import {
  changeMemberRoleAndOutletsSchema,
  isValidUsername,
  normalizeUsername,
  type ChangeMemberRoleAndOutletsInput,
  type MemberDirectoryView,
} from '../shared'
import {
  identityIdGen,
  requireActorPermission,
  type IdentityAuthActor,
  type IdentityServiceDeps,
} from './code-crypto'
import {
  bumpAppUserVersion,
  setAppUserUsername,
  countActiveOwnersExcluding,
  existsActiveUsername,
} from './app-user.repo'
import {
  findActiveMemberTarget,
  listActiveRolesOfUser,
  listMemberAppUsers,
  listMemberEmailsViaDefiner,
  listMemberOutletAssignments,
  listOutletsByIds,
  listPendingInviteEmailsForUsers,
  listRolesByIds,
  replaceUserOutlets,
  type MemberAssignmentDbRow,
} from './member-directory.repo'
import { listPinStatusesForTenant } from './pin.repo'
import { deriveStaffPinsForUser } from './pin.service'
import { assertActorMayAssignRoles } from './role-assign-guard'
import { groupBy } from '~/lib/group-by'

export interface ListMembersFilter {
  search?: string
  roleId?: string
  outletId?: string
}

function isMemberWithinActorScope(
  assignments: readonly Pick<MemberAssignmentDbRow, 'outletId'>[],
  actorOutletIds: readonly string[] | null | undefined,
): boolean {
  if (actorOutletIds === null) {
    return true
  }
  if (!Array.isArray(actorOutletIds) || actorOutletIds.length === 0) {
    return false
  }
  if (assignments.length === 0) {
    return false
  }
  const allowed = new Set(actorOutletIds)
  return assignments.every((a) => a.outletId !== null && allowed.has(a.outletId))
}

export async function listMembers(
  actor: IdentityAuthActor,
  filter?: ListMembersFilter,
): Promise<MemberDirectoryView[]> {
  requireActorPermission(actor, 'user.manage')
  const searchTerm = filter?.search?.trim().toLowerCase() || ''

  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const users = await listMemberAppUsers(tx, actor.tenantId)
    const activeEmails = await listMemberEmailsViaDefiner(tx)
    const pendingUserIds = users.filter((u) => u.membershipStatus === 'PENDING').map((u) => u.id)
    const pendingEmails = await listPendingInviteEmailsForUsers(tx, actor.tenantId, pendingUserIds)
    const allAssignments = await listMemberOutletAssignments(tx, actor.tenantId)
    const pinStatuses = await listPinStatusesForTenant(tx, actor.tenantId)

    const assignmentsByUser = groupBy(allAssignments, (row) => row.userId)

    const results: MemberDirectoryView[] = []
    for (const user of users) {
      const memberAssignments = assignmentsByUser.get(user.id) ?? []
      if (!isMemberWithinActorScope(memberAssignments, actor.outletIds)) {
        continue
      }

      if (filter?.roleId && !memberAssignments.some((a) => a.roleId === filter.roleId)) {
        continue
      }
      if (filter?.outletId && !memberAssignments.some((a) => a.outletId === filter.outletId)) {
        continue
      }

      const email =
        user.membershipStatus === 'ACTIVE'
          ? (activeEmails.get(user.id) ?? null)
          : (pendingEmails.get(user.id) ?? null)

      if (searchTerm) {
        const nameMatch = user.displayName.toLowerCase().includes(searchTerm)
        const emailMatch = email ? email.toLowerCase().includes(searchTerm) : false
        const usernameMatch = user.username ? user.username.toLowerCase().includes(searchTerm) : false
        if (!nameMatch && !emailMatch && !usernameMatch) {
          continue
        }
      }

      results.push({
        appUserId: user.id,
        displayName: user.displayName,
        username: user.username,
        email,
        membershipStatus: user.membershipStatus === 'PENDING' ? 'PENDING' : 'ACTIVE',
        isActive: user.isActive,
        pinStatus: pinStatuses.get(user.id) ?? 'unset',
        assignments: memberAssignments.map((a) => ({
          outletId: a.outletId,
          outletCode: a.outletCode,
          outletName: a.outletName,
          roleId: a.roleId,
          roleCode: a.roleCode,
          roleName: a.roleName,
        })),
      })
    }

    return results
  })
}

export async function changeMemberRoleAndOutlets(
  actor: IdentityAuthActor,
  rawInput: ChangeMemberRoleAndOutletsInput,
  deps?: IdentityServiceDeps,
): Promise<MemberDirectoryView> {
  requireActorPermission(actor, 'user.manage')
  const parsed = parseOrThrow(
    changeMemberRoleAndOutletsSchema,
    rawInput,
    'admin.users.editAccess.invalidInput',
  )
  const nowIso = nowIsoFrom(deps)

  // Reject duplicate outlet keys so intent is unambiguous.
  const seenOutletKeys = new Set<string>()
  for (const a of parsed.assignments) {
    const key = assignmentOutletKey(a.outletId)
    if (seenOutletKeys.has(key)) {
      throw new AppError('VALIDATION_FAILED', 'admin.users.editAccess.duplicateOutlet')
    }
    seenOutletKeys.add(key)
  }

  // One role per member, and tenant-wide access cannot be mixed with specific outlets.
  if (new Set(parsed.assignments.map((a) => a.roleId)).size > 1) {
    throw new AppError('VALIDATION_FAILED', 'admin.users.editAccess.singleRole')
  }
  if (parsed.assignments.length > 1 && parsed.assignments.some((a) => a.outletId === null)) {
    throw new AppError('VALIDATION_FAILED', 'admin.users.editAccess.singleScope')
  }

  return withTenant(actor.tenantId, async (tx) => {
    const target = await findActiveMemberTarget(tx, actor.tenantId, parsed.appUserId)
    if (!target) {
      throw new AppError('VALIDATION_FAILED', 'admin.users.editAccess.memberNotFound')
    }

    const currentAssignments = await listMemberOutletAssignments(
      tx,
      actor.tenantId,
      parsed.appUserId,
    )

    if (!isMemberWithinActorScope(currentAssignments, actor.outletIds)) {
      throw new AppError('FORBIDDEN', 'Target member is outside your outlet scope')
    }
    if (!isMemberWithinActorScope(parsed.assignments, actor.outletIds)) {
      throw new AppError('FORBIDDEN', 'Requested outlet assignment is outside your scope')
    }

    const requestedRoleIds = Array.from(new Set(parsed.assignments.map((a) => a.roleId)))
    const roleRows = await listRolesByIds(tx, actor.tenantId, requestedRoleIds)
    if (roleRows.length !== requestedRoleIds.length) {
      throw new AppError('VALIDATION_FAILED', 'admin.users.role.notFound')
    }
    const roleCodeById = new Map(roleRows.map((r) => [r.id, r.code]))

    const requestedOutletIds = Array.from(
      new Set(parsed.assignments.map((a) => a.outletId).filter((id): id is string => id !== null)),
    )
    if (requestedOutletIds.length > 0) {
      const outletRows = await listOutletsByIds(tx, actor.tenantId, requestedOutletIds)
      if (outletRows.length !== requestedOutletIds.length) {
        throw new AppError('VALIDATION_FAILED', 'admin.users.editAccess.invalidOutlet')
      }
    }

    const targetCurrentlyHasOwner = currentAssignments.some(
      (a) => a.roleCode === OWNER_ROLE_CODE,
    )
    const targetWillHaveOwner = parsed.assignments.some(
      (a) => roleCodeById.get(a.roleId) === OWNER_ROLE_CODE,
    )

    if (targetCurrentlyHasOwner || targetWillHaveOwner) {
      const actorRoles = await listActiveRolesOfUser(tx, actor.tenantId, actor.appUserId)
      if (!actorRoles.some((r) => r.roleCode === OWNER_ROLE_CODE)) {
        throw new AppError('FORBIDDEN', 'Only Owner can assign or modify the Owner role')
      }
    }

    if (targetCurrentlyHasOwner && !targetWillHaveOwner) {
      const remainingOwners = await countActiveOwnersExcluding(
        tx,
        actor.tenantId,
        parsed.appUserId,
      )
      if (remainingOwners < 1) {
        throw new AppError('VALIDATION_FAILED', 'admin.users.lastOwner')
      }
    }

    // Only newly granted (outlet, role) pairs are checked; unchanged assignments stay allowed.
    const pairKey = (outletId: string | null, roleId: string) =>
      `${assignmentOutletKey(outletId)}:${roleId}`
    const currentPairs = new Set(currentAssignments.map((a) => pairKey(a.outletId, a.roleId)))
    await assertActorMayAssignRoles(
      tx,
      actor,
      parsed.assignments
        .filter((a) => !currentPairs.has(pairKey(a.outletId, a.roleId)))
        .map((a) => a.roleId),
    )

    let nextUsername = target.username
    let usernameChanged = false
    if (parsed.username !== undefined) {
      const normalized = normalizeUsername(parsed.username)
      if (normalized !== target.username) {
        if (!isValidUsername(normalized)) {
          throw new AppError('VALIDATION_FAILED', 'admin.users.username.invalid')
        }
        nextUsername = normalized
        usernameChanged = true
      }
    }

    const { result: diff } = await writeMaster(
      tx,
      { actorUserId: actor.appUserId },
      async (w) => {
        // A role delete holds the master write lock; re-check now that we hold it.
        const activeRoles = await listRolesByIds(tx, actor.tenantId, requestedRoleIds)
        if (activeRoles.length !== requestedRoleIds.length) {
          throw new AppError('VALIDATION_FAILED', 'admin.users.role.notFound')
        }
        const res = await replaceUserOutlets(tx, w, {
          appUserId: parsed.appUserId,
          assignments: parsed.assignments,
          newId: () => identityIdGen.newId(),
          nowIso,
        })
        if (usernameChanged) {
          // Checked under the write lock, so two admins cannot take one username.
          if (await existsActiveUsername(tx, actor.tenantId, nextUsername!, parsed.appUserId)) {
            throw new AppError('VALIDATION_FAILED', 'admin.users.username.taken')
          }
          await setAppUserUsername(tx, w, parsed.appUserId, nextUsername)
        }
        await bumpAppUserVersion(tx, w, parsed.appUserId, nowIso)
        await deriveStaffPinsForUser(tx, w, {
          tenantId: actor.tenantId,
          userId: parsed.appUserId,
          nowIso,
        })
        return res
      },
    )

    await appendAudit(
      tx,
      {
        action: 'user.changed',
        entityType: 'app_user',
        entityId: parsed.appUserId,
        entityLabel: target.displayName,
        beforeData: {
          assignments: diff.before,
          ...(usernameChanged ? { username: target.username } : {}),
        },
        afterData: {
          assignments: diff.after,
          ...(usernameChanged ? { username: nextUsername } : {}),
        },
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
      },
      { newId: () => identityIdGen.newId(), nowIso: () => nowIso },
    )

    const updatedAssignments = await listMemberOutletAssignments(
      tx,
      actor.tenantId,
      parsed.appUserId,
    )
    // The write above never changes name, status, or activity, so the target read earlier is current.
    const isPending = target.membershipStatus === 'PENDING'
    const email = isPending
      ? ((await listPendingInviteEmailsForUsers(tx, actor.tenantId, [parsed.appUserId])).get(
          parsed.appUserId,
        ) ?? null)
      : ((await listMemberEmailsViaDefiner(tx)).get(parsed.appUserId) ?? null)
    const pinStatuses = await listPinStatusesForTenant(tx, actor.tenantId, parsed.appUserId)

    return {
      appUserId: parsed.appUserId,
      displayName: target.displayName,
      username: nextUsername,
      email,
      membershipStatus: isPending ? 'PENDING' : 'ACTIVE',
      isActive: target.isActive,
      pinStatus: pinStatuses.get(parsed.appUserId) ?? 'unset',
      assignments: updatedAssignments.map((a) => ({
        outletId: a.outletId,
        outletCode: a.outletCode,
        outletName: a.outletName,
        roleId: a.roleId,
        roleCode: a.roleCode,
        roleName: a.roleName,
      })),
    }
  })
}
