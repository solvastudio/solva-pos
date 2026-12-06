import '@tanstack/react-start/server-only'
import { createHash } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { parseIsoUtcMs } from '~/lib/kernel'
import type { TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { getContext } from '~/server/logging/log-context'
import { isAuditAction } from '../domain/actions'
import { canonicalizeAudit, type CanonicalAuditFields } from '../domain/canonical'
import { isAuditChannel, type AuditChannel } from '../domain/channel'
import { assertNoSensitive } from '../domain/redaction'
import { truncateIp, uaFamily } from '../domain/request-context'
import {
  ensureHead,
  findByChainSeq,
  findByIds,
  GENESIS_HASH,
  insertEntries,
  lockHead,
  readRange,
  updateHead,
  type NewAuditLogRow,
} from './audit.repo'

export interface AuditEntryInput {
  id?: string
  action: string
  entityType: string
  entityId?: string | null
  beforeData?: unknown
  afterData?: unknown
  reasonCode?: string | null
  reasonText?: string | null
  actorUserId?: string | null
  approverUserId?: string | null
  outletId?: string | null
  registerId?: string | null
  deviceId?: string | null
  occurredAtDevice?: string | null
  clockOffsetMs?: number | null
  occurredAt: string
  businessDate?: string | null
  commandId?: string | null
  requestRef?: string | null
  schemaVersion?: number | null
  appVersion?: string | null
  /** Origin channel; defaults to ADMIN inside an authenticated admin request, otherwise SYSTEM. */
  channel?: AuditChannel | null
  batchId?: string | null
  /** Already truncated. When omitted the request context (admin requests only) is used. */
  ipTrunc?: string | null
  uaFamily?: string | null
  entityLabel?: string | null
  rootEntityType?: string | null
  rootEntityId?: string | null
}

export type VerifyAuditChainResult =
  | { ok: true; checked: number }
  | { ok: false; brokenAtSeq: number; reason: 'PREV_HASH' | 'ROW_HASH' | 'SEQ_GAP' }

export interface AuditDeps {
  newId: () => string
  nowIso: () => string
}

export interface AppendedAudit {
  id: string
  chainSeq: number
  replay: boolean
}

const PAGE_SIZE = 500

function normalizeIsoMs(iso: string): string {
  const ms = parseIsoUtcMs(iso)
  return new Date(ms).toISOString()
}

function normalizeOptionalIsoMs(iso: string | null | undefined): string | null {
  if (iso === undefined || iso === null) return null
  return normalizeIsoMs(iso)
}

function computeRowHash(prevHash: Buffer, fields: CanonicalAuditFields): Buffer {
  const canonical = canonicalizeAudit(fields)
  return createHash('sha256')
    .update(prevHash)
    .update(Buffer.from(canonical, 'utf8'))
    .digest()
}

async function currentTenantId(tx: TenantTx): Promise<string> {
  const res = await tx.execute(
    sql`SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid AS tenant_id`,
  )
  const raw = (res.rows[0] as { tenant_id?: unknown } | undefined)?.tenant_id
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new AppError('FORBIDDEN', 'Missing tenant context for audit operation')
  }
  return raw.toLowerCase()
}

function validateInput(input: AuditEntryInput): void {
  if (!isAuditAction(input.action)) {
    throw new AppError('VALIDATION_FAILED', `Unknown audit action: "${input.action}"`)
  }

  try {
    assertNoSensitive(input.beforeData)
    assertNoSensitive(input.afterData)
  } catch (err) {
    throw new AppError('VALIDATION_FAILED', err instanceof Error ? err.message : 'Sensitive field rejected')
  }

  const actorUserId = input.actorUserId ?? null
  const approverUserId = input.approverUserId ?? null
  if (actorUserId !== null && approverUserId !== null && actorUserId === approverUserId) {
    throw new AppError('VALIDATION_FAILED', 'Approver must be different from actor')
  }

  if (input.channel != null && !isAuditChannel(input.channel)) {
    throw new AppError('VALIDATION_FAILED', `Unknown audit channel: "${input.channel}"`)
  }

  const hasRootType = input.rootEntityType != null
  const hasRootId = input.rootEntityId != null
  if (hasRootType !== hasRootId) {
    throw new AppError('VALIDATION_FAILED', 'rootEntityType and rootEntityId must be set together')
  }
}

function resolveContext(input: AuditEntryInput): {
  channel: string
  ipTrunc: string | null
  uaFamily: string | null
} {
  const ctx = getContext()
  const ip = input.ipTrunc !== undefined ? input.ipTrunc : ctx?.clientIp ? truncateIp(ctx.clientIp) : null
  const ua =
    input.uaFamily !== undefined ? input.uaFamily : ctx?.userAgent ? uaFamily(ctx.userAgent) : null
  return {
    channel: input.channel ?? ctx?.auditChannel ?? 'SYSTEM',
    ipTrunc: ip,
    uaFamily: ua,
  }
}

function cleanLabel(label: string | null | undefined): string | null {
  const trimmed = label?.trim()
  return trimmed ? trimmed.slice(0, 200) : null
}

/**
 * Appends several entries to the tenant chain with ONE head lock, ONE insert, ONE head update.
 * Entries whose `id` already exists are returned as `replay: true` and not written again.
 */
export async function appendAuditBatch(
  tx: TenantTx,
  inputs: readonly AuditEntryInput[],
  deps: AuditDeps,
): Promise<AppendedAudit[]> {
  if (inputs.length === 0) return []

  for (const input of inputs) validateInput(input)

  const explicitIds = inputs.map((i) => i.id).filter((id): id is string => Boolean(id))
  if (new Set(explicitIds).size !== explicitIds.length) {
    throw new AppError('VALIDATION_FAILED', 'Duplicate audit entry id in batch')
  }

  const results: Array<AppendedAudit | null> = inputs.map(() => null)
  const pending: Array<{ index: number; input: AuditEntryInput; id: string }> = []
  const existingSeqById = await findByIds(tx, explicitIds)

  for (let index = 0; index < inputs.length; index += 1) {
    const input = inputs[index]!
    if (input.id) {
      const existingSeq = existingSeqById.get(input.id)
      if (existingSeq !== undefined) {
        results[index] = { id: input.id, chainSeq: existingSeq, replay: true }
        continue
      }
    }
    pending.push({ index, input, id: input.id ?? deps.newId() })
  }

  if (pending.length === 0) return results as AppendedAudit[]

  const tenantId = await currentTenantId(tx)
  await ensureHead(tx, tenantId)
  const head = await lockHead(tx, tenantId)
  if (!head) {
    throw new AppError('INTERNAL_ERROR', 'Failed to lock audit chain head')
  }

  let seq = head.lastSeq
  let prevHash = head.lastHash
  let lastRecordedAt = ''
  const rows: NewAuditLogRow[] = []

  for (const { index, input, id } of pending) {
    seq += 1
    const context = resolveContext(input)
    const recordedAt = normalizeIsoMs(deps.nowIso())

    const fields: CanonicalAuditFields = {
      id,
      tenantId,
      chainSeq: seq,
      outletId: input.outletId ?? null,
      registerId: input.registerId ?? null,
      deviceId: input.deviceId ?? null,
      actorUserId: input.actorUserId ?? null,
      approverUserId: input.approverUserId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      beforeData: input.beforeData ?? null,
      afterData: input.afterData ?? null,
      reasonCode: input.reasonCode ?? null,
      reasonText: input.reasonText ?? null,
      occurredAtDevice: normalizeOptionalIsoMs(input.occurredAtDevice),
      clockOffsetMs: input.clockOffsetMs ?? null,
      occurredAt: normalizeIsoMs(input.occurredAt),
      recordedAt,
      businessDate: input.businessDate ?? null,
      commandId: input.commandId ?? null,
      requestRef: input.requestRef ?? null,
      schemaVersion: input.schemaVersion ?? null,
      appVersion: input.appVersion ?? null,
      channel: context.channel,
      batchId: input.batchId ?? null,
      ipTrunc: context.ipTrunc,
      uaFamily: context.uaFamily,
      entityLabel: cleanLabel(input.entityLabel),
      rootEntityType: input.rootEntityType ?? null,
      rootEntityId: input.rootEntityId ?? null,
    }

    const rowHash = computeRowHash(prevHash, fields)
    rows.push({ ...fields, prevHash, rowHash } as NewAuditLogRow)
    results[index] = { id, chainSeq: seq, replay: false }
    prevHash = rowHash
    lastRecordedAt = recordedAt
  }

  await insertEntries(tx, rows)
  await updateHead(tx, tenantId, seq, prevHash, lastRecordedAt)
  return results as AppendedAudit[]
}

export async function appendAudit(
  tx: TenantTx,
  input: AuditEntryInput,
  deps: AuditDeps,
): Promise<AppendedAudit> {
  const [result] = await appendAuditBatch(tx, [input], deps)
  return result!
}

export async function verifyAuditChain(
  tx: TenantTx,
  opts?: { fromSeq?: number; toSeq?: number },
): Promise<VerifyAuditChainResult> {
  const tenantId = await currentTenantId(tx)
  const fromSeq = opts?.fromSeq ?? 1
  const toSeq = opts?.toSeq ?? null

  if (!Number.isSafeInteger(fromSeq) || fromSeq < 1) {
    throw new AppError('VALIDATION_FAILED', `Invalid fromSeq: ${fromSeq}`)
  }
  if (toSeq !== null && (!Number.isSafeInteger(toSeq) || toSeq < fromSeq)) {
    throw new AppError('VALIDATION_FAILED', `Invalid toSeq: ${toSeq}`)
  }

  let expectedSeq = fromSeq
  let expectedPrevHash: Buffer = GENESIS_HASH

  if (fromSeq > 1) {
    const anchor = await findByChainSeq(tx, tenantId, fromSeq - 1)
    if (!anchor) {
      const firstAfter = await readRange(tx, tenantId, fromSeq, toSeq, 1)
      if (firstAfter.length > 0) {
        return { ok: false, brokenAtSeq: fromSeq - 1, reason: 'SEQ_GAP' }
      }
      return { ok: true, checked: 0 }
    }
    expectedPrevHash = anchor.rowHash
  }

  let checked = 0
  let cursorSeq = fromSeq

  while (true) {
    const batch = await readRange(tx, tenantId, cursorSeq, toSeq, PAGE_SIZE)
    if (batch.length === 0) break

    for (const row of batch) {
      if (row.chainSeq !== expectedSeq) {
        return { ok: false, brokenAtSeq: expectedSeq, reason: 'SEQ_GAP' }
      }
      if (!row.prevHash.equals(expectedPrevHash)) {
        return { ok: false, brokenAtSeq: row.chainSeq, reason: 'PREV_HASH' }
      }

      const recomputed = computeRowHash(row.prevHash, {
        id: row.id,
        tenantId: row.tenantId,
        chainSeq: row.chainSeq,
        outletId: row.outletId,
        registerId: row.registerId,
        deviceId: row.deviceId,
        actorUserId: row.actorUserId,
        approverUserId: row.approverUserId,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        beforeData: row.beforeData,
        afterData: row.afterData,
        reasonCode: row.reasonCode,
        reasonText: row.reasonText,
        occurredAtDevice: row.occurredAtDevice,
        clockOffsetMs: row.clockOffsetMs,
        occurredAt: row.occurredAt,
        recordedAt: row.recordedAt,
        businessDate: row.businessDate,
        commandId: row.commandId,
        requestRef: row.requestRef,
        schemaVersion: row.schemaVersion,
        appVersion: row.appVersion,
        channel: row.channel,
        batchId: row.batchId,
        ipTrunc: row.ipTrunc,
        uaFamily: row.uaFamily,
        entityLabel: row.entityLabel,
        rootEntityType: row.rootEntityType,
        rootEntityId: row.rootEntityId,
      })

      if (!row.rowHash.equals(recomputed)) {
        return { ok: false, brokenAtSeq: row.chainSeq, reason: 'ROW_HASH' }
      }

      checked += 1
      expectedSeq += 1
      expectedPrevHash = row.rowHash
    }

    cursorSeq = batch[batch.length - 1]!.chainSeq + 1
    if (batch.length < PAGE_SIZE || (toSeq !== null && cursorSeq > toSeq)) {
      break
    }
  }

  return { ok: true, checked }
}
