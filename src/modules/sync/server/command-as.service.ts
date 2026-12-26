import '@tanstack/react-start/server-only'
import { type PushCommandEnvelope } from '~/lib/contracts'
import { normalizeSemverAppVersion } from '~/lib/app-version'
import { canonicalJson } from '~/lib/kernel'
import { withTenant, type TenantTx } from '~/server/db'
import { CommandRejected, type SyncDeviceIdentity } from '../domain/command-types'
import { getCommandHandler, type ServerCommandHandler } from './command-registry'
import { insertAttentionRecord } from './idempotency.repo'
import { sha256Hex } from './push-support'
import { HoldDependencyError, HashMismatchReplayError, attentionRecordParams, parseCommandOrReject, claimAndRunCommand, type ProcessCommandAsResult } from './command-runner'

export interface ProcessCommandAsOptions {
  tx?: TenantTx
  reqClockOffsetMs?: number
  receivedAtIso?: string
  appVersion?: string | null
  requestRef: string
  markStatus?: 'ACKED' | 'ACCEPTED_MANUAL'
  allowReplaceAttention?: boolean
  lockTimeoutMs?: number
  overrideReturnChecks?: boolean
}


interface CommandAsRunArgs {
  handler: ServerCommandHandler<unknown>
  identity: SyncDeviceIdentity
  cmd: PushCommandEnvelope
  parsedPayload: unknown
  payloadHash: string
  payloadSize: number
  opts: ProcessCommandAsOptions
  appVersion: string | null
  receivedAtIso: string
  startedAt: number
}

function claimAndRunCommandAs(tx: TenantTx, args: CommandAsRunArgs): Promise<ProcessCommandAsResult> {
  const { identity, opts } = args
  return claimAndRunCommand(tx, {
    ...args,
    device: identity,
    requestRef: opts.requestRef,
    clockOffsetMs: opts.reqClockOffsetMs ?? 0,
    allowReplaceAttention: opts.allowReplaceAttention,
    status: opts.markStatus ?? 'ACKED',
    overrideReturnChecks: opts.overrideReturnChecks,
  })
}

/** Turns a `processCommandAs` failure into a HELD/ATTENTION item (parking rejected commands); rethrows others. */
async function commandAsFailureResult(
  err: unknown,
  args: CommandAsRunArgs,
): Promise<ProcessCommandAsResult> {
  const { identity, cmd, payloadHash, payloadSize, opts, appVersion, receivedAtIso } = args
  if (err instanceof HoldDependencyError) {
    return { replay: false, item: { id: cmd.id, outcome: 'HELD' } }
  }
  if (err instanceof HashMismatchReplayError) {
    return {
      replay: false,
      item: {
        id: cmd.id,
        outcome: 'ATTENTION',
        reason_class: 'STRUCTURAL',
        reason_code: 'VALIDATION_FAILED',
        ref: opts.requestRef,
      },
    }
  }
  if (err instanceof CommandRejected) {
    const durationMs = Math.max(0, Math.round(performance.now() - args.startedAt))
    await withTenant(identity.tenantId, async (tx) => {
      await insertAttentionRecord(
        tx,
        attentionRecordParams({
          cmd,
          device: identity,
          payloadHash,
          payloadSize,
          reasonClass: err.reasonClass,
          reasonCode: err.reasonCode,
          detail: err.detail,
          requestRef: opts.requestRef,
          appVersion,
          receivedAtIso,
          durationMs,
        }),
      )
    })
    return {
      replay: false,
      item: {
        id: cmd.id,
        outcome: 'ATTENTION',
        reason_class: err.reasonClass,
        reason_code: err.reasonCode,
        ref: opts.requestRef,
      },
    }
  }
  throw err
}

/**
 * Executes a single command directly under a pre-resolved `SyncDeviceIdentity`
 * without verifying a live device Bearer token (used by `acceptManual` for revoked/
 * authorization-blocked items and `importPendingFile` for offline recovery files).
 */
export async function processCommandAs(
  identity: SyncDeviceIdentity,
  cmd: PushCommandEnvelope,
  opts: ProcessCommandAsOptions,
): Promise<ProcessCommandAsResult> {
  const startedAt = performance.now()
  const receivedAtIso = opts.receivedAtIso ?? new Date().toISOString()
  const safeAppVersion = normalizeSemverAppVersion(opts.appVersion ?? null)

  const handler = getCommandHandler(cmd.type)
  if (!handler) {
    throw new CommandRejected('STRUCTURAL', 'VALIDATION_FAILED', `unknown command type: ${cmd.type}`)
  }

  const parsedPayload = parseCommandOrReject(handler, cmd)

  const rawJsonText = JSON.stringify(cmd.payload ?? null) ?? 'null'
  const payloadSize = Buffer.byteLength(rawJsonText, 'utf8')
  const payloadHash = sha256Hex(
    canonicalJson({
      type: cmd.type,
      schema_version: cmd.schema_version,
      payload: parsedPayload,
    }),
  )

  const runArgs: CommandAsRunArgs = {
    handler,
    identity,
    cmd,
    parsedPayload,
    payloadHash,
    payloadSize,
    opts,
    appVersion: safeAppVersion,
    receivedAtIso,
    startedAt,
  }

  if (opts.tx) {
    return claimAndRunCommandAs(opts.tx, runArgs)
  }

  try {
    return await withTenant(identity.tenantId, (tx) => claimAndRunCommandAs(tx, runArgs), {
      statementTimeoutMs: 10_000,
      lockTimeoutMs: opts.lockTimeoutMs,
    })
  } catch (err: unknown) {
    return commandAsFailureResult(err, runArgs)
  }
}

export type { ProcessCommandAsResult }
