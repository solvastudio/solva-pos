import '@tanstack/react-start/server-only'
import { normalizeSemverAppVersion } from '~/lib/app-version'
import { canonicalJson } from '~/lib/kernel'
import { withTenant, type TenantTx } from '~/server/db'
import { type SyncDeviceIdentity } from '../domain/command-types'
import { completeIdempotencyAck } from './idempotency.repo'
import { sha256Hex } from './push-support'
import { claimOrLoadExisting } from './command-runner'

export interface ExecuteOnlineCommandParams {
  device: SyncDeviceIdentity
  commandId: string
  commandType: 'HandOverBill' | 'AcceptBill' | 'CancelBillHandover'
  schemaVersion: number
  appVersion: string | null
  requestRef: string
  payload: unknown
  nowIso?: string
}

export interface OnlineCommandConflictError {
  readonly kind: 'HASH_MISMATCH' | 'UNSUPPORTED_SCHEMA'
  readonly message: string
}

/**
 * Executes a `channel='ONLINE'` command (`device_seq = NULL`) inside a single tenant transaction.
 * Only successful executions are persisted in `idempotency_command`; thrown errors roll back the claim.
 */
export async function executeOnlineCommand<TResult extends Record<string, unknown>>(
  params: ExecuteOnlineCommandParams,
  run: (tx: TenantTx, receivedAtIso: string) => Promise<TResult>,
): Promise<{ result: TResult; replay: boolean; serverTime: string }> {
  const startedAt = performance.now()
  const receivedAtIso = params.nowIso ?? new Date().toISOString()
  const safeAppVersion = normalizeSemverAppVersion(params.appVersion)
  const rawJsonText = JSON.stringify(params.payload ?? null) ?? 'null'
  const payloadSize = Buffer.byteLength(rawJsonText, 'utf8')
  const payloadHash = sha256Hex(
    canonicalJson({
      type: params.commandType,
      schema_version: params.schemaVersion,
      payload: params.payload ?? null,
    }),
  )

  return withTenant(
    params.device.tenantId,
    async (tx) => {
      const claim = await claimOrLoadExisting(tx, {
        commandId: params.commandId,
        tenantId: params.device.tenantId,
        deviceId: params.device.deviceId,
        registerId: params.device.registerId,
        outletId: params.device.outletId,
        commandType: params.commandType,
        channel: 'ONLINE',
        schemaVersion: params.schemaVersion,
        deviceSeq: null,
        payloadHash,
        payloadSize,
        requestRef: params.requestRef,
        appVersion: safeAppVersion,
        receivedAtIso,
      })

      if (!claim.claimed) {
        if (claim.existing.payloadHash !== payloadHash) {
          const err = new Error('Online idempotency key reused with mismatched payload')
          err.name = 'OnlineIdempotencyMismatchError'
          throw err
        }
        return {
          result: claim.existing.result as TResult,
          replay: true,
          serverTime: receivedAtIso,
        }
      }

      const ackResult = await run(tx, receivedAtIso)
      const durationMs = Math.max(0, Math.round(performance.now() - startedAt))
      await completeIdempotencyAck(tx, {
        tenantId: params.device.tenantId,
        commandId: params.commandId,
        status: 'ACKED',
        result: ackResult,
        processedAtIso: receivedAtIso,
        durationMs,
      })

      return {
        result: ackResult,
        replay: false,
        serverTime: receivedAtIso,
      }
    },
    { statementTimeoutMs: 10_000 },
  )
}
