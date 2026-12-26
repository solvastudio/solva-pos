import '@tanstack/react-start/server-only'
import { ZodError } from 'zod'
import { ContractError, getLatestSchemaVersion, hasRegisteredCommandSchema, parseCommandPayload, type PushCommandEnvelope, type PushResultItem } from '~/lib/contracts'
import { runtimeIdGenerator as syncIdGen } from '~/lib/runtime-id'
import { type TenantTx } from '~/server/db'
import { createLogger } from '~/server/log'
import { CommandRejected, WAITER_FORBIDDEN_TYPES, type CommandContext, type SyncDeviceIdentity } from '../domain/command-types'
import { type ServerCommandHandler } from './command-registry'
import { claimIdempotencyRow, type ExistingIdempotencyRow, completeIdempotencyAck, deleteCommandFailureAttempt, findAttentionReasonByCommandId, findIdempotencyByCommandId, findParentCommandStatuses, incrementAttemptCount, insertAttentionRecord } from './idempotency.repo'
import { assertPayloadMatchesDeviceScope, sanitizeDetail } from './push-support'

/** Claims a command once and runs its handler; shared by every channel that executes commands. */

export const log = createLogger('sync.push')

export class HoldDependencyError extends Error {
  constructor() {
    super('HELD')
    this.name = 'HoldDependencyError'
  }
}

export class HashMismatchReplayError extends Error {
  constructor() {
    super('HASH_MISMATCH')
    this.name = 'HashMismatchReplayError'
  }
}

type ClaimParams = Parameters<typeof claimIdempotencyRow>[1]

type AttentionRecordParams = Parameters<typeof insertAttentionRecord>[1]

/** Claim parameters for a command that arrived through the outbox channel. */
function outboxClaimParams(args: {
  cmd: PushCommandEnvelope
  device: SyncDeviceIdentity
  payloadHash: string
  payloadSize: number
  requestRef: string
  appVersion: string | null
  receivedAtIso: string
}): ClaimParams {
  const { cmd, device } = args
  return {
    commandId: cmd.id,
    tenantId: device.tenantId,
    deviceId: device.deviceId,
    registerId: device.registerId,
    outletId: device.outletId,
    commandType: cmd.type,
    channel: 'OUTBOX',
    schemaVersion: cmd.schema_version,
    deviceSeq: cmd.device_seq,
    payloadHash: args.payloadHash,
    payloadSize: args.payloadSize,
    requestRef: args.requestRef,
    appVersion: args.appVersion,
    receivedAtIso: args.receivedAtIso,
  }
}

/**
 * Claims the idempotency row for a command, or loads the row that already exists for it.
 * A conflict without a visible row means the id belongs to another tenant (row-level security hides it).
 */
export async function claimOrLoadExisting(
  tx: TenantTx,
  params: ClaimParams,
): Promise<{ claimed: true } | { claimed: false; existing: ExistingIdempotencyRow }> {
  if (await claimIdempotencyRow(tx, params)) {
    return { claimed: true }
  }
  const existing = await findIdempotencyByCommandId(tx, params.tenantId, params.commandId)
  if (!existing) {
    throw new Error('Missing existing idempotency row after conflict')
  }
  return { claimed: false, existing }
}

/** Result replayed to the device for a command that was already parked in the attention queue. */
async function attentionReplayItem(
  tx: TenantTx,
  tenantId: string,
  commandId: string,
  fallbackRef: string,
): Promise<PushResultItem> {
  const att = await findAttentionReasonByCommandId(tx, tenantId, commandId)
  return {
    id: commandId,
    outcome: 'ATTENTION',
    reason_class: att?.reasonClass === 'AUTHORIZATION' ? 'AUTHORIZATION' : 'STRUCTURAL',
    reason_code: att?.reasonCode ?? 'VALIDATION_FAILED',
    ref: att?.requestRef ?? fallbackRef,
  }
}

/** Parameters for the `idempotency_command` + `attention_item` rows written when a command is rejected. */
export function attentionRecordParams(args: {
  cmd: PushCommandEnvelope
  device: SyncDeviceIdentity
  payloadHash: string
  payloadSize: number
  reasonClass: 'STRUCTURAL' | 'AUTHORIZATION'
  reasonCode: string
  detail: string | null | undefined
  requestRef: string
  appVersion: string | null
  receivedAtIso: string
  durationMs: number
  attemptCount?: number
}): AttentionRecordParams {
  const { cmd, device } = args
  return {
    attentionId: syncIdGen.newId(),
    commandId: cmd.id,
    tenantId: device.tenantId,
    deviceId: device.deviceId,
    registerId: device.registerId,
    outletId: device.outletId,
    commandType: cmd.type,
    schemaVersion: cmd.schema_version,
    deviceSeq: cmd.device_seq,
    payloadHash: args.payloadHash,
    payloadSize: args.payloadSize,
    rawPayload: cmd.payload ?? {},
    reasonClass: args.reasonClass,
    reasonCode: args.reasonCode,
    detail: sanitizeDetail(args.detail ?? undefined),
    blockedByCommandId: null,
    requestRef: args.requestRef,
    appVersion: args.appVersion,
    receivedAtIso: args.receivedAtIso,
    durationMs: args.durationMs,
    attemptCount: args.attemptCount,
  }
}

/** Parses a command payload; every failure is reported as a `CommandRejected`, never another error type. */
export function parseCommandOrReject(
  handler: ServerCommandHandler<unknown>,
  cmd: PushCommandEnvelope,
): unknown {
  try {
    const hasContract = hasRegisteredCommandSchema(cmd.type)
    const contractPayload = hasContract
      ? parseCommandPayload(cmd.type, cmd.schema_version, cmd.payload)
      : cmd.payload
    const parsedVersion = hasContract
      ? (getLatestSchemaVersion(cmd.type) ?? cmd.schema_version)
      : cmd.schema_version
    return handler.parse(contractPayload, parsedVersion)
  } catch (err: unknown) {
    if (err instanceof CommandRejected) throw err
    if (err instanceof ContractError) {
      const code = err.code === 'UPDATE_REQUIRED' ? 'SCHEMA_NOT_MIGRATABLE' : 'VALIDATION_FAILED'
      throw new CommandRejected('STRUCTURAL', code, err.message)
    }
    const msg =
      err instanceof ZodError
        ? err.issues[0]?.message ?? 'Invalid command payload'
        : err instanceof Error
          ? err.message
          : 'Invalid command payload'
    throw new CommandRejected('STRUCTURAL', 'VALIDATION_FAILED', msg)
  }
}

/** Holds the command while a parent is missing or in ATTENTION; rejects when a parent was dismissed. */
async function assertDependenciesSatisfied(
  tx: TenantTx,
  tenantId: string,
  dependsOn: readonly string[],
): Promise<void> {
  if (dependsOn.length === 0) return
  const parentMap = await findParentCommandStatuses(tx, tenantId, dependsOn)
  for (const depId of dependsOn) {
    const depStatus = parentMap.get(depId)
    if (!depStatus || depStatus === 'ATTENTION') {
      throw new HoldDependencyError()
    }
    if (depStatus === 'DISMISSED') {
      throw new CommandRejected(
        'STRUCTURAL',
        'UNKNOWN_REFERENCE',
        `Dependency ${depId} was dismissed`,
      )
    }
  }
}

function assertCommandAllowedForDevice(
  cmd: PushCommandEnvelope,
  parsedPayload: unknown,
  device: SyncDeviceIdentity,
): void {
  assertPayloadMatchesDeviceScope(cmd.payload, device)
  assertPayloadMatchesDeviceScope(parsedPayload, device)
  if (device.registerType === 'WAITER' && WAITER_FORBIDDEN_TYPES.has(cmd.type)) {
    throw new CommandRejected(
      'AUTHORIZATION',
      'FORBIDDEN',
      `Waiter register cannot execute ${cmd.type}`,
    )
  }
}

function buildCommandContext(params: {
  cmd: PushCommandEnvelope
  appVersion: string | null
  clockOffsetMs: number
  receivedAtIso: string
  requestRef: string
  device: SyncDeviceIdentity
  overrideReturnChecks?: boolean
}): CommandContext {
  const { cmd } = params
  return {
    commandId: cmd.id,
    deviceSeq: cmd.device_seq,
    schemaVersion: cmd.schema_version,
    appVersion: params.appVersion,
    createdAtDevice: cmd.created_at_device,
    clockOffsetMs: params.clockOffsetMs,
    receivedAtIso: params.receivedAtIso,
    requestRef: params.requestRef,
    device: params.device,
    overrideReturnChecks: params.overrideReturnChecks,
  }
}

/** Shared tail of command processing: dependency check, device-scope guard, handler, idempotency ACK. */
async function runHandlerAndAck(
  tx: TenantTx,
  args: {
    handler: ServerCommandHandler<unknown>
    cmd: PushCommandEnvelope
    parsedPayload: unknown
    device: SyncDeviceIdentity
    appVersion: string | null
    clockOffsetMs: number
    receivedAtIso: string
    requestRef: string
    startedAt: number
    status?: 'ACKED' | 'ACCEPTED_MANUAL'
    overrideReturnChecks?: boolean
  },
): Promise<Record<string, unknown>> {
  const { handler, cmd, parsedPayload, device } = args
  await assertDependenciesSatisfied(tx, device.tenantId, cmd.depends_on)

  assertCommandAllowedForDevice(cmd, parsedPayload, device)

  const cmdCtx = buildCommandContext({
    cmd,
    appVersion: args.appVersion,
    clockOffsetMs: args.clockOffsetMs,
    receivedAtIso: args.receivedAtIso,
    requestRef: args.requestRef,
    device,
    overrideReturnChecks: args.overrideReturnChecks,
  })

  const ackResult = await handler.handle(tx, cmdCtx, parsedPayload)
  const durationMs = Math.max(0, Math.round(performance.now() - args.startedAt))
  await completeIdempotencyAck(tx, {
    tenantId: device.tenantId,
    commandId: cmd.id,
    ...(args.status ? { status: args.status } : {}),
    result: ackResult,
    processedAtIso: args.receivedAtIso,
    durationMs,
  })
  await deleteCommandFailureAttempt(tx, device.tenantId, cmd.id)
  return ackResult
}

export interface ProcessCommandAsResult {
  readonly item: PushResultItem
  readonly replay: boolean
}

interface ClaimAndRunArgs {
  handler: ServerCommandHandler<unknown>
  cmd: PushCommandEnvelope
  device: SyncDeviceIdentity
  parsedPayload: unknown
  payloadHash: string
  payloadSize: number
  appVersion: string | null
  requestRef: string
  receivedAtIso: string
  clockOffsetMs: number
  startedAt: number
  /** Count a replay as another delivery attempt (outbox channel only). */
  countReplay?: boolean
  /** Run the command again over a parked ATTENTION row, even with a different payload. */
  allowReplaceAttention?: boolean
  status?: 'ACKED' | 'ACCEPTED_MANUAL'
  overrideReturnChecks?: boolean
}

/** Inside the tenant transaction: claims the command and runs it, or replays the stored result. */
export async function claimAndRunCommand(
  tx: TenantTx,
  args: ClaimAndRunArgs,
): Promise<ProcessCommandAsResult> {
  const { cmd, device, payloadHash } = args
  const claim = await claimOrLoadExisting(
    tx,
    outboxClaimParams({
      cmd,
      device,
      payloadHash,
      payloadSize: args.payloadSize,
      requestRef: args.requestRef,
      appVersion: args.appVersion,
      receivedAtIso: args.receivedAtIso,
    }),
  )

  if (!claim.claimed) {
    const { existing } = claim
    if (existing.payloadHash !== payloadHash && !(args.allowReplaceAttention && existing.status === 'ATTENTION')) {
      throw new HashMismatchReplayError()
    }

    if (args.countReplay) {
      await incrementAttemptCount(tx, device.tenantId, cmd.id)
    }

    if (existing.status === 'ACKED' || existing.status === 'ACCEPTED_MANUAL') {
      return { replay: true, item: { id: cmd.id, outcome: 'ACK', result: existing.result } }
    }

    if (!args.allowReplaceAttention) {
      return { replay: true, item: await attentionReplayItem(tx, device.tenantId, cmd.id, args.requestRef) }
    }
  }

  const ackResult = await runHandlerAndAck(tx, args)
  return { replay: false, item: { id: cmd.id, outcome: 'ACK', result: ackResult } }
}
