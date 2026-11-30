import '@tanstack/react-start/server-only'
import { keyForAccount } from '~/lib/ratelimit/login-policy'
import { runtimeIdGenerator } from '~/lib/runtime-id'
import { appendAudit, type AuditEntryInput } from '~/modules/audit/public'
import {
  resolveLoginAuditSubject,
  type LoginAuditSubject,
  type TenantAuthMetadata,
} from '~/modules/identity/public'
import { withTenant } from '~/server/db'
import { createLogger } from '~/server/log'

const log = createLogger('auth.audit')

export const LOGIN_FAIL_BURST_THRESHOLD = 5
export const LOGIN_FAIL_WINDOW_MS = 15 * 60_000
const MAX_TRACKED_WINDOWS = 5_000

interface FailureWindow {
  count: number
  startMs: number
  burstLogged: boolean
  blockedLogged: boolean
}

const windows = new Map<string, FailureWindow>()

function windowFor(key: string, nowMs: number): FailureWindow {
  const current = windows.get(key)
  if (current && nowMs - current.startMs <= LOGIN_FAIL_WINDOW_MS) return current
  if (windows.size >= MAX_TRACKED_WINDOWS) {
    const oldest = windows.keys().next().value
    if (oldest !== undefined) windows.delete(oldest)
  }
  const fresh: FailureWindow = { count: 0, startMs: nowMs, burstLogged: false, blockedLogged: false }
  windows.set(key, fresh)
  return fresh
}

/** Counts one failed login; `emitBurst` is true exactly once per window, at the threshold. */
export function noteLoginFailure(key: string, nowMs: number): { count: number; emitBurst: boolean } {
  const w = windowFor(key, nowMs)
  w.count += 1
  const emitBurst = w.count >= LOGIN_FAIL_BURST_THRESHOLD && !w.burstLogged
  if (emitBurst) w.burstLogged = true
  return { count: w.count, emitBurst }
}

/** Notes a login attempt rejected by the limiter; `emitBlocked` is true once per window. */
export function noteLoginBlocked(key: string, nowMs: number): { count: number; emitBlocked: boolean } {
  const w = windowFor(key, nowMs)
  const emitBlocked = !w.blockedLogged
  if (emitBlocked) w.blockedLogged = true
  return { count: w.count, emitBlocked }
}

export function clearLoginFailures(key: string): void {
  windows.delete(key)
}

export function resetLoginAuditForTests(): void {
  windows.clear()
}

export function loginAuditTrackedCount(): number {
  return windows.size
}

/** Counters are keyed by tenant and hashed email, so counting needs no database access. */
function counterKey(tenantId: string, email: string): string {
  return `${tenantId}:${keyForAccount(email)}`
}

async function writeAudit(tenantId: string, entry: AuditEntryInput): Promise<void> {
  await withTenant(tenantId, (tx) =>
    appendAudit(tx, entry, {
      newId: () => runtimeIdGenerator.newId(),
      nowIso: () => new Date().toISOString(),
    }),
  )
}

function subjectEntry(
  action: AuditEntryInput['action'],
  subject: LoginAuditSubject,
  nowMs: number,
  extra: Partial<AuditEntryInput> = {},
): AuditEntryInput {
  return {
    action,
    entityType: 'app_user',
    entityId: subject.appUserId,
    entityLabel: subject.displayName,
    channel: 'ADMIN',
    occurredAt: new Date(nowMs).toISOString(),
    ...extra,
  }
}

/** Runs best-effort work without delaying the caller; failures only reach the operational log. */
function fireAndForget(task: () => Promise<void>, what: string): void {
  void task().catch((err: unknown) => {
    log.warn({ err, reason: what }, 'login audit write failed')
  })
}

export function auditLoginSucceeded(
  tenant: TenantAuthMetadata,
  authUserId: string,
  email: string,
  nowMs = Date.now(),
): void {
  clearLoginFailures(counterKey(tenant.tenantId, email))
  fireAndForget(async () => {
    const subject = await resolveLoginAuditSubject(tenant.tenantId, tenant.authOrgId, { authUserId })
    if (!subject) return
    await writeAudit(
      tenant.tenantId,
      subjectEntry('auth.login_succeeded', subject, nowMs, { actorUserId: subject.appUserId }),
    )
  }, 'login_succeeded')
}

export function auditLoginFailed(
  tenant: TenantAuthMetadata,
  email: string,
  nowMs = Date.now(),
): void {
  const { count, emitBurst } = noteLoginFailure(counterKey(tenant.tenantId, email), nowMs)
  if (!emitBurst) return
  fireAndForget(async () => {
    const subject = await resolveLoginAuditSubject(tenant.tenantId, tenant.authOrgId, { email })
    if (!subject) return
    await writeAudit(
      tenant.tenantId,
      subjectEntry('auth.login_failed_burst', subject, nowMs, {
        actorUserId: null,
        afterData: { failures: count, windowMinutes: LOGIN_FAIL_WINDOW_MS / 60_000 },
      }),
    )
  }, 'login_failed')
}

export function auditLoginBlocked(
  tenant: TenantAuthMetadata,
  email: string,
  nowMs = Date.now(),
): void {
  const { count, emitBlocked } = noteLoginBlocked(counterKey(tenant.tenantId, email), nowMs)
  if (!emitBlocked) return
  fireAndForget(async () => {
    const subject = await resolveLoginAuditSubject(tenant.tenantId, tenant.authOrgId, { email })
    if (!subject) return
    await writeAudit(
      tenant.tenantId,
      subjectEntry('auth.login_blocked', subject, nowMs, {
        actorUserId: null,
        afterData: { failures: count },
      }),
    )
  }, 'login_blocked')
}

/** Logout and password change: the caller already knows the signed-in member. */
export function auditSignedInEvent(
  tenant: TenantAuthMetadata,
  action: 'auth.logout' | 'auth.password_changed',
  member: LoginAuditSubject,
  nowMs = Date.now(),
): void {
  fireAndForget(
    () =>
      writeAudit(
        tenant.tenantId,
        subjectEntry(action, member, nowMs, { actorUserId: member.appUserId }),
      ),
    action,
  )
}
