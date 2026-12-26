import '@tanstack/react-start/server-only'
import { safeFailureDetail } from './push-support'
import { SUPPORTED_SCHEMA_VERSIONS, SCHEMA_VERSION, type PushCommandEnvelope, type PushRequest, type PushResponse, type PushResultItem } from '~/lib/contracts'
import { normalizeSemverAppVersion } from '~/lib/app-version'
import { canonicalJson } from '~/lib/kernel'
import { withTenant } from '~/server/db'
import { getSyncPushMaxFailureAttempts, getSyncPushMaxTransientAttempts } from '~/server/env'
import { getContext, runWithContext } from '~/server/logging/log-context'
import { CommandRejected, type SyncDeviceIdentity } from '../domain/command-types'
import { getCommandHandler } from './command-registry'
import { getDeviceStatusPort } from './device-status-port'
import { evaluateClientVersion, getReleasePolicy, releaseBlock, UpdateRequiredError } from './release.service'
import { sha256Hex } from './push-support'
import { log, parseCommandOrReject, claimAndRunCommand } from './command-runner'
import { resolveCommandFailure, recordAttentionRejection } from './push-failure'
export {
  type ProcessCommandAsOptions,
  type ProcessCommandAsResult,
  processCommandAs,
} from './command-as.service'
export {
  type ExecuteOnlineCommandParams,
  type OnlineCommandConflictError,
  executeOnlineCommand,
} from './online-command.service'

export { safeFailureDetail }

const ONLINE_ONLY_COMMANDS = new Set(['HandOverBill', 'AcceptBill', 'CancelBillHandover'])

export interface PushRequestMeta {
  schemaVersion: number
  appVersion: string | null
  syncProtocol: number | null
  requestRef: string
}

export interface ProcessPushDeps {
  nowIso?: () => string
  lockTimeoutMs?: number
  /** Attempts before a deterministic/internal handler failure is escalated to the attention queue. */
  maxFailureAttempts?: number
  /** Much higher bound for transient DB failures (lock timeout, deadlock, connection loss). */
  maxTransientAttempts?: number
}

interface ProcessSingleCommandParams {
  device: SyncDeviceIdentity
  cmd: PushCommandEnvelope
  reqClockOffsetMs: number
  meta: { appVersion: string | null; requestRef: string }
  receivedAtIso: string
  lockTimeoutMs?: number
  maxFailureAttempts?: number
  maxTransientAttempts?: number
}

async function processSingleCommand(params: ProcessSingleCommandParams): Promise<PushResultItem> {
  const {
    device,
    cmd,
    reqClockOffsetMs,
    meta,
    receivedAtIso,
    lockTimeoutMs,
    maxFailureAttempts = 10,
    maxTransientAttempts = 200,
  } = params
  const startedAt = performance.now()
  const parentCtx = getContext() ?? {
    reqId: meta.requestRef,
    env: process.env.APP_ENV ?? 'development',
    appVersion: meta.appVersion ?? 'v0.0.0-dev',
  }

  return runWithContext(
    {
      ...parentCtx,
      commandId: cmd.id,
      tenantId: device.tenantId,
      deviceId: device.deviceId,
      registerId: device.registerId,
    },
    async (): Promise<PushResultItem> => {
      const rawJsonText = JSON.stringify(cmd.payload ?? null) ?? 'null'
      const payloadSize = Buffer.byteLength(rawJsonText, 'utf8')
      let parsedPayload: unknown = null
      let payloadHash = sha256Hex(
        canonicalJson({
          type: cmd.type,
          schema_version: cmd.schema_version,
          payload: cmd.payload ?? null,
        }),
      )

      const recordAttention = (
        reasonClass: 'STRUCTURAL' | 'AUTHORIZATION',
        reasonCode: string,
        detail: string | null,
        attemptCount?: number,
      ): Promise<PushResultItem> =>
        recordAttentionRejection({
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
        })

      if (ONLINE_ONLY_COMMANDS.has(cmd.type)) {
        return recordAttention(
          'STRUCTURAL',
          'VALIDATION_FAILED',
          `Online-only command ${cmd.type} cannot be pushed via outbox`,
        )
      }

      const handler = getCommandHandler(cmd.type)
      if (!handler) {
        return recordAttention('STRUCTURAL', 'VALIDATION_FAILED', `unknown command type: ${cmd.type}`)
      }

      try {
        parsedPayload = parseCommandOrReject(handler, cmd)
      } catch (err: unknown) {
        if (err instanceof CommandRejected) {
          return recordAttention(err.reasonClass, err.reasonCode, err.detail ?? null)
        }
        throw err
      }

      payloadHash = sha256Hex(
        canonicalJson({
          type: cmd.type,
          schema_version: cmd.schema_version,
          payload: parsedPayload,
        }),
      )

      try {
        const txResult = await withTenant(
          device.tenantId,
          async (tx) => {
            const run = await claimAndRunCommand(tx, {
              handler,
              cmd,
              device,
              parsedPayload,
              payloadHash,
              payloadSize,
              appVersion: meta.appVersion,
              requestRef: meta.requestRef,
              receivedAtIso,
              clockOffsetMs: reqClockOffsetMs,
              startedAt,
              countReplay: true,
            })
            return run.item
          },
          { statementTimeoutMs: 10_000, lockTimeoutMs },
        )

        const durationMs = Math.max(0, Math.round(performance.now() - startedAt))
        log.info(
          {
            commandId: cmd.id,
            commandType: cmd.type,
            schemaVersion: cmd.schema_version,
            outcome: txResult.outcome,
            durationMs,
          },
          'command processed',
        )
        return txResult
      } catch (err: unknown) {
        return resolveCommandFailure(err, {
          cmd,
          device,
          requestRef: meta.requestRef,
          receivedAtIso,
          startedAt,
          maxFailureAttempts,
          maxTransientAttempts,
          recordAttention,
        })
      }
    },
  )
}

export async function processPush(
  device: SyncDeviceIdentity,
  req: PushRequest,
  meta: PushRequestMeta,
  deps?: ProcessPushDeps,
): Promise<PushResponse> {
  const receivedAtIso = (deps?.nowIso ?? (() => new Date().toISOString()))()
  const maxFailureAttempts = Math.max(
    1,
    deps?.maxFailureAttempts ?? getSyncPushMaxFailureAttempts(),
  )
  const maxTransientAttempts = Math.max(
    maxFailureAttempts,
    deps?.maxTransientAttempts ?? getSyncPushMaxTransientAttempts(),
  )
  const policy = await getReleasePolicy()
  const release = releaseBlock(policy)

  if (!SUPPORTED_SCHEMA_VERSIONS.includes(meta.schemaVersion)) {
    throw new UpdateRequiredError(release, `Unsupported schema version: ${meta.schemaVersion}`)
  }

  const safeAppVersion = normalizeSemverAppVersion(meta.appVersion)
  const versionEval = evaluateClientVersion(
    {
      appVersion: safeAppVersion,
      schemaVersion: meta.schemaVersion,
      nowIso: receivedAtIso,
    },
    policy,
  )
  if (!versionEval.ok) {
    throw new UpdateRequiredError(release, `Client rejected by release policy: ${versionEval.reason}`)
  }

  const sorted = [...req.commands].sort((a, b) => a.device_seq - b.device_seq)

  const results: PushResultItem[] = []
  let ackCount = 0
  let hasRetry = false

  const readClock = deps?.nowIso ?? (() => new Date().toISOString())

  for (const cmd of sorted) {
    // Server processing time is per command (BR-HPP-004, RSK-A31): a batch of many commands must not
    // share one request-level timestamp for `received_at` / `processed_at`.
    const commandReceivedAtIso = readClock()
    const item = await processSingleCommand({
      device,
      cmd,
      reqClockOffsetMs: req.clock_offset_ms,
      meta: { appVersion: safeAppVersion, requestRef: meta.requestRef },
      receivedAtIso: commandReceivedAtIso,
      lockTimeoutMs: deps?.lockTimeoutMs,
      maxFailureAttempts,
      maxTransientAttempts,
    })
    if (item.outcome === 'ACK') ackCount += 1
    if (item.outcome === 'RETRY') hasRetry = true
    results.push(item)
  }

  const statusPort = getDeviceStatusPort()
  if (statusPort) {
    await withTenant(
      device.tenantId,
      async (tx) => {
        await statusPort.touchDeviceStatus(tx, device.tenantId, device.deviceId, {
          lastAttemptAt: receivedAtIso,
          lastPushAt: receivedAtIso,
          appVersion: safeAppVersion,
          schemaVersion: meta.schemaVersion,
          syncProtocolVersion: meta.syncProtocol,
          clockOffsetMs: req.clock_offset_ms,
          clockOffsetAt: receivedAtIso,
        })

        if (ackCount >= 1 && !hasRetry) {
          await statusPort.extendCredentialIfNeeded(tx, device.tenantId, device.deviceId, receivedAtIso)
        }
      },
      { statementTimeoutMs: 5_000 },
    )
  }

  return {
    server_time: receivedAtIso,
    results,
    max_schema_version: SCHEMA_VERSION,
    release,
  }
}
