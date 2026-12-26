import '@tanstack/react-start/server-only'
import { type PushCommandEnvelope, type PushResultItem } from '~/lib/contracts'
import { withTenant } from '~/server/db'
import { getNotifier } from '~/server/notify/notifier'
import { CommandRejected, type SyncDeviceIdentity } from '../domain/command-types'
import { deleteCommandFailureAttempt, insertAttentionRecord, recordCommandFailureAttempt } from './idempotency.repo'
import { extractPgErrorCode, isTransientPgError, safeFailureDetail } from './push-support'
import { log, HoldDependencyError, HashMismatchReplayError, attentionRecordParams } from './command-runner'

/** Turns a failed push command into a HELD, retry or ATTENTION result. */

interface CommandFailureContext {
  cmd: PushCommandEnvelope
  device: SyncDeviceIdentity
  requestRef: string
  receivedAtIso: string
  startedAt: number
  maxFailureAttempts: number
  maxTransientAttempts: number
  recordAttention: (
    reasonClass: 'STRUCTURAL' | 'AUTHORIZATION',
    reasonCode: string,
    detail: string | null,
    attemptCount?: number,
  ) => Promise<PushResultItem>
}

/** Maps an error thrown while processing a pushed command to its result (ATTENTION, HELD or RETRY). */
export async function resolveCommandFailure(
  err: unknown,
  failure: CommandFailureContext,
): Promise<PushResultItem> {
  const { cmd, recordAttention } = failure
  const durationMs = Math.max(0, Math.round(performance.now() - failure.startedAt))

  if (err instanceof HashMismatchReplayError) {
    log.error(
      {
        commandId: cmd.id,
        commandType: cmd.type,
        schemaVersion: cmd.schema_version,
        outcome: 'ATTENTION',
        reason: 'payload_hash_mismatch',
        durationMs,
      },
      'idempotency key reused with mismatched payload',
    )
    return {
      id: cmd.id,
      outcome: 'ATTENTION',
      reason_class: 'STRUCTURAL',
      reason_code: 'VALIDATION_FAILED',
      ref: failure.requestRef,
    }
  }

  if (err instanceof HoldDependencyError) {
    log.info(
      {
        commandId: cmd.id,
        commandType: cmd.type,
        schemaVersion: cmd.schema_version,
        outcome: 'HELD',
        durationMs,
      },
      'command held on unmet dependency',
    )
    return { id: cmd.id, outcome: 'HELD' }
  }

  if (err instanceof CommandRejected) {
    return recordAttention(err.reasonClass, err.reasonCode, err.detail ?? null)
  }

  return resolveUnexpectedFailure(err, failure, durationMs)
}

/**
 * Counts a failed attempt for an unexpected error and decides between RETRY and escalating the command
 * to the attention queue once the attempt limit is reached.
 */
async function resolveUnexpectedFailure(
  err: unknown,
  failure: CommandFailureContext,
  durationMs: number,
): Promise<PushResultItem> {
  const { cmd, device, receivedAtIso, maxFailureAttempts, maxTransientAttempts, recordAttention } =
    failure

  const transientPg = isTransientPgError(err)
  const pgCode = transientPg ? extractPgErrorCode(err) : null
  const trackedErrorCode = pgCode ?? 'INTERNAL_ERROR'
  const safeDetail = safeFailureDetail(err)
  const attemptLimit = transientPg ? maxTransientAttempts : maxFailureAttempts

  let attemptCount: number
  try {
    attemptCount = await withTenant(
      device.tenantId,
      async (tx) =>
        recordCommandFailureAttempt(tx, {
          tenantId: device.tenantId,
          commandId: cmd.id,
          lastErrorCode: trackedErrorCode,
          updatedAtIso: receivedAtIso,
        }),
      { statementTimeoutMs: 5_000 },
    )
  } catch (trackErr: unknown) {
    log.warn(
      { err: trackErr, commandId: cmd.id, outcome: 'RETRY' },
      'failed to persist command failure attempt count',
    )
    return { id: cmd.id, outcome: 'RETRY' }
  }

  if (attemptCount >= attemptLimit) {
    const detailPrefix = transientPg
      ? `Repeated transient DB failure (${trackedErrorCode})`
      : `Repeated internal handler error (${attemptCount} attempts)`
    const detail = `${detailPrefix}: ${safeDetail}`
    const attentionRes = await recordAttention(
      'STRUCTURAL',
      'INTERNAL_ERROR',
      detail,
      attemptCount,
    )
    getNotifier().notify('error_spike', {
      code: 'INTERNAL_ERROR',
      ref: failure.requestRef,
      count: attemptCount,
    })
    return attentionRes
  }

  if (transientPg) {
    log.warn(
      {
        commandId: cmd.id,
        commandType: cmd.type,
        schemaVersion: cmd.schema_version,
        reason: `attempt_${attemptCount}_of_${attemptLimit}`,
        outcome: 'RETRY',
        durationMs,
      },
      'transient DB contention during command push',
    )
    return { id: cmd.id, outcome: 'RETRY' }
  }

  log.error(
    {
      err,
      commandId: cmd.id,
      commandType: cmd.type,
      schemaVersion: cmd.schema_version,
      reason: `attempt_${attemptCount}_of_${attemptLimit}`,
      outcome: 'RETRY',
      durationMs,
    },
    'unexpected server error during command push',
  )
  return { id: cmd.id, outcome: 'RETRY' }
}

/** Parks a rejected command in the attention queue (one transaction) and builds the push result item. */
export async function recordAttentionRejection(args: {
  cmd: PushCommandEnvelope
  device: SyncDeviceIdentity
  meta: { appVersion: string | null; requestRef: string }
  receivedAtIso: string
  lockTimeoutMs: number | undefined
  startedAt: number
  payloadHash: string
  payloadSize: number
  reasonClass: 'STRUCTURAL' | 'AUTHORIZATION'
  reasonCode: string
  detail: string | null
  attemptCount?: number
}): Promise<PushResultItem> {
  const {
    cmd,
    device,
    meta,
    receivedAtIso,
    lockTimeoutMs,
    startedAt,
    payloadHash,
    payloadSize,
    reasonClass,
    reasonCode,
    detail,
    attemptCount,
  } = args
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt))
    await withTenant(
      device.tenantId,
      async (tx) => {
        await insertAttentionRecord(
          tx,
          attentionRecordParams({
            cmd,
            device,
            payloadHash,
            payloadSize,
            reasonClass,
            reasonCode,
            detail,
            requestRef: meta.requestRef,
            appVersion: meta.appVersion,
            receivedAtIso,
            durationMs,
            attemptCount,
          }),
        )
        await deleteCommandFailureAttempt(tx, device.tenantId, cmd.id)
      },
      { statementTimeoutMs: 10_000, lockTimeoutMs },
    )

    log.error(
      {
        commandId: cmd.id,
        commandType: cmd.type,
        schemaVersion: cmd.schema_version,
        outcome: 'ATTENTION',
        reason: reasonCode,
        durationMs,
      },
      'command rejected to attention queue',
    )
    return {
      id: cmd.id,
      outcome: 'ATTENTION',
      reason_class: reasonClass,
      reason_code: reasonCode,
      ref: meta.requestRef,
    }
}
