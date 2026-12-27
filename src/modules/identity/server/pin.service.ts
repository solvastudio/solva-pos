import '@tanstack/react-start/server-only'
import { verifyPassword } from 'better-auth/crypto'
import { appendAudit } from '~/modules/audit/public'
import { writeMaster, type MasterWriter } from '~/modules/sync/public'
import {
  checkLogin,
  recordLoginFailure,
  recordLoginSuccess,
} from '~/server/auth/rate-limit/login-limiter'
import { withTenant, withTenantReadOnly, type TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { nowIsoFrom } from '~/server/service-deps'
import { validatePin } from '../domain/pin-policy'
import {
  identityIdGen,
  requireActorPermission,
  type IdentityAuthActor,
  type IdentityServiceDeps,
} from './code-crypto'
import { DEFAULT_ARGON2ID_PARAMS, deriveVerifier, generateSalt16, staffPinHash } from './kdf'
import {
  bumpUserAndOutletsVersion,
  findAppUserById,
} from './app-user.repo'
import { findAuthUserEmailById, findCredentialPasswordHash } from './auth-account.repo'
import { assertActorMayActOnMember } from './member-act-guard'
import {
  deleteUserPinCredential,
  findMaxStaffPinEpoch,
  findUserPinCredential,
  listActiveCredentialsForOutlet,
  listActiveDeviceIdsForUser,
  listExistingStaffPinsForUser,
  tombstoneStaffPinsByIds,
  upsertStaffPinRows,
  upsertUserPinCredential,
  type UserPinCredentialRow,
} from './pin.repo'

/**
 * Derives or updates `staff_pin` rows across all active devices in the user's assigned outlets,
 * and tombstones rows for any device no longer in scope (BR-AUT-003/004, FLOW-01/02).
 */
export async function deriveStaffPinsForUser(
  tx: TenantTx,
  w: MasterWriter,
  params: {
    tenantId: string
    userId: string
    nowIso: string
    credential?: UserPinCredentialRow
  },
): Promise<void> {
  const cred = params.credential ?? (await findUserPinCredential(tx, params.tenantId, params.userId))
  const targetDeviceIds = cred
    ? await listActiveDeviceIdsForUser(tx, params.tenantId, params.userId)
    : []
  const targetSet = new Set(targetDeviceIds)

  const existing = await listExistingStaffPinsForUser(tx, params.tenantId, params.userId)
  const existingByDevice = new Map(existing.map((r) => [r.deviceId, r]))

  const toTombstone = existing
    .filter((r) => r.deletedAt === null && !targetSet.has(r.deviceId))
    .map((r) => r.id)

  await tombstoneStaffPinsByIds(tx, w, params.tenantId, toTombstone, params.nowIso)

  if (!cred) return

  await upsertStaffPinRows(
    tx,
    w,
    targetDeviceIds.map((deviceId) => {
      const deviceSalt = generateSalt16()
      return {
        id: existingByDevice.get(deviceId)?.id ?? identityIdGen.newId(),
        tenantId: params.tenantId,
        userId: params.userId,
        deviceId,
        deviceSalt,
        pinHash: staffPinHash(deviceSalt, cred.verifier),
        kdfAlgo: cred.kdfAlgo,
        kdfParams: cred.kdfParams,
        kdfSalt: cred.kdfSalt,
        pinEpoch: cred.pinEpoch,
        nowIso: params.nowIso,
      }
    }),
  )
}

/**
 * Derives `staff_pin` entries for a newly enrolled active device across all ACTIVE
 * credentialed staff assigned to `outletId` (or tenant-wide `outlet_id IS NULL`).
 */
export async function deriveStaffPinsForDevice(
  tx: TenantTx,
  w: MasterWriter,
  params: {
    tenantId: string
    deviceId: string
    outletId: string
    nowIso: string
    credentials?: readonly UserPinCredentialRow[]
  },
): Promise<void> {
  const creds =
    params.credentials ?? (await listActiveCredentialsForOutlet(tx, params.tenantId, params.outletId))
  await upsertStaffPinRows(
    tx,
    w,
    creds.map((cred) => {
      const deviceSalt = generateSalt16()
      return {
        id: identityIdGen.newId(),
        tenantId: params.tenantId,
        userId: cred.userId,
        deviceId: params.deviceId,
        deviceSalt,
        pinHash: staffPinHash(deviceSalt, cred.verifier),
        kdfAlgo: cred.kdfAlgo,
        kdfParams: cred.kdfParams,
        kdfSalt: cred.kdfSalt,
        pinEpoch: cred.pinEpoch,
        nowIso: params.nowIso,
      }
    }),
  )
}

export interface PreparedPin {
  readonly kdfSalt: Buffer
  readonly verifier: Buffer
}

/** Validates the PIN policy and runs the slow hash. */
export async function preparePin(pin: string): Promise<PreparedPin> {
  const policy = validatePin(pin)
  if (!policy.ok) {
    const msgKey =
      policy.reason === 'WEAK'
        ? 'admin.users.pin.policyWeak'
        : policy.reason === 'NOT_DIGITS'
          ? 'admin.users.pin.policyDigits'
          : 'admin.users.pin.policyLength'
    throw new AppError('VALIDATION_FAILED', msgKey)
  }

  const kdfSalt = generateSalt16()
  const verifier = await deriveVerifier(pin, kdfSalt, DEFAULT_ARGON2ID_PARAMS, 'ARGON2ID')
  return { kdfSalt, verifier }
}

/**
 * Stores a new PIN for one member and derives it to their devices. Callers decide who may do this.
 * Must run inside `writeMaster`.
 */
export async function storeUserPin(
  tx: TenantTx,
  w: MasterWriter,
  params: {
    tenantId: string
    userId: string
    userLabel: string
    prepared: PreparedPin
    setBy: string
    nowIso: string
  },
): Promise<number> {
  const existing = await findUserPinCredential(tx, params.tenantId, params.userId)
  const deliveredEpoch = await findMaxStaffPinEpoch(tx, params.tenantId, params.userId)
  const pinEpoch = Math.max(existing?.pinEpoch ?? 0, deliveredEpoch) + 1

  await upsertUserPinCredential(tx, {
    tenantId: params.tenantId,
    userId: params.userId,
    kdfAlgo: 'ARGON2ID',
    kdfParams: DEFAULT_ARGON2ID_PARAMS,
    kdfSalt: params.prepared.kdfSalt,
    verifier: params.prepared.verifier,
    pinEpoch,
    pinSetAt: params.nowIso,
    pinSetBy: params.setBy,
  })

  const nextCred: UserPinCredentialRow = {
    userId: params.userId,
    tenantId: params.tenantId,
    kdfAlgo: 'ARGON2ID',
    kdfParams: DEFAULT_ARGON2ID_PARAMS,
    kdfSalt: params.prepared.kdfSalt,
    verifier: params.prepared.verifier,
    pinEpoch,
  }

  await bumpUserAndOutletsVersion(tx, w, params.userId, params.nowIso)
  await deriveStaffPinsForUser(tx, w, {
    tenantId: params.tenantId,
    userId: params.userId,
    nowIso: params.nowIso,
    credential: nextCred,
  })

  await appendAudit(
    tx,
    {
      action: 'pin.reset',
      entityType: 'user_pin_credential',
      entityId: params.userId,
      entityLabel: params.userLabel,
      rootEntityType: 'app_user',
      rootEntityId: params.userId,
      beforeData: existing ? { epoch: existing.pinEpoch } : null,
      afterData: { epoch: pinEpoch },
      actorUserId: params.setBy,
      occurredAt: params.nowIso,
    },
    { newId: () => identityIdGen.newId(), nowIso: () => params.nowIso },
  )

  return pinEpoch
}

/** A signed-in member sets their own POS PIN, confirmed with their account password (BR-AUT-003). */
export async function setOwnPin(
  actor: IdentityAuthActor,
  input: { password: string; pin: string },
  deps?: IdentityServiceDeps,
): Promise<{ pinEpoch: number }> {
  const nowIso = nowIsoFrom(deps)
  const nowMs = Date.parse(nowIso)

  return withTenant(actor.tenantId, async (tx) => {
    const profile = await findAppUserById(tx, actor.tenantId, actor.appUserId)
    if (
      !profile ||
      profile.deletedAt !== null ||
      !profile.isActive ||
      profile.membershipStatus !== 'ACTIVE' ||
      !profile.authUserId
    ) {
      throw new AppError('FORBIDDEN', 'Member cannot set a PIN')
    }

    const email = await findAuthUserEmailById(tx, profile.authUserId)
    const storedHash = await findCredentialPasswordHash(tx, profile.authUserId)
    if (!email || !storedHash) {
      throw new AppError('FORBIDDEN', 'Member cannot set a PIN')
    }

    const loginCheck = await checkLogin({
      email,
      slug: actor.tenantSlug,
      nowMs,
    })
    if (!loginCheck.allowed) {
      throw new AppError('RATE_LIMITED', 'error.RATE_LIMITED.action')
    }

    const valid = await verifyPassword({ hash: storedHash, password: input.password })
    if (!valid) {
      await recordLoginFailure({ email, slug: actor.tenantSlug, nowMs })
      throw new AppError('VALIDATION_FAILED', 'account.pin.wrongPassword')
    }
    recordLoginSuccess(email)

    // Argon2 is costly on purpose: only spend it on a caller who passed the checks above.
    const prepared = await preparePin(input.pin)

    const { result: pinEpoch } = await writeMaster(tx, { actorUserId: actor.appUserId }, (w) =>
      storeUserPin(tx, w, {
        tenantId: actor.tenantId,
        userId: actor.appUserId,
        userLabel: profile.displayName,
        prepared,
        setBy: actor.appUserId,
        nowIso,
      }),
    )

    return { pinEpoch }
  })
}

export async function getOwnPinStatus(
  actor: IdentityAuthActor,
): Promise<{ username: string | null; hasPin: boolean }> {
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const profile = await findAppUserById(tx, actor.tenantId, actor.appUserId)
    const cred = await findUserPinCredential(tx, actor.tenantId, actor.appUserId)
    return {
      username: profile?.username ?? null,
      hasPin: cred !== null,
    }
  })
}

export async function deletePin(
  actor: IdentityAuthActor,
  input: { userId: string },
  deps?: IdentityServiceDeps,
): Promise<{ userId: string }> {
  requireActorPermission(actor, 'user.manage')
  const nowIso = nowIsoFrom(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const user = await findAppUserById(tx, actor.tenantId, input.userId)
    if (!user || user.deletedAt !== null) {
      throw new AppError('VALIDATION_FAILED', 'admin.users.memberInactive')
    }
    await assertActorMayActOnMember(tx, actor, input.userId)

    const existing = await findUserPinCredential(tx, actor.tenantId, input.userId)
    if (!existing) {
      return { userId: input.userId }
    }

    await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      await deleteUserPinCredential(tx, actor.tenantId, input.userId)
      await bumpUserAndOutletsVersion(tx, w, input.userId, nowIso)
      await deriveStaffPinsForUser(tx, w, {
        tenantId: actor.tenantId,
        userId: input.userId,
        nowIso,
      })
      return true
    })

    await appendAudit(
      tx,
      {
        action: 'pin.deleted',
        entityType: 'user_pin_credential',
        entityId: input.userId,
        entityLabel: user.displayName,
        rootEntityType: 'app_user',
        rootEntityId: input.userId,
        beforeData: { epoch: existing.pinEpoch },
        afterData: null,
        actorUserId: actor.appUserId,
        occurredAt: nowIso,
      },
      { newId: () => identityIdGen.newId(), nowIso: () => nowIso },
    )

    return { userId: input.userId }
  })
}
