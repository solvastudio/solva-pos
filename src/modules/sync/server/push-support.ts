import '@tanstack/react-start/server-only'
import { createHash } from 'node:crypto'
import { serializeError } from '~/server/logging/error-serializer'
import { CommandRejected, type SyncDeviceIdentity } from '../domain/command-types'

const TRANSIENT_PG_CODES = new Set(['55P03', '40001', '40P01', '57P01', '53300', '57014'])

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export function extractPgErrorCode(err: unknown): string | null {
  let curr: unknown = err
  for (let i = 0; i < 5 && curr && typeof curr === 'object'; i += 1) {
    const rec = curr as { code?: unknown; cause?: unknown }
    if (typeof rec.code === 'string') {
      return rec.code
    }
    curr = rec.cause
  }
  return null
}

export function isTransientPgError(err: unknown): boolean {
  const code = extractPgErrorCode(err)
  return code !== null && (TRANSIENT_PG_CODES.has(code) || code.startsWith('08'))
}

export function assertPayloadMatchesDeviceScope(payload: unknown, device: SyncDeviceIdentity): void {
  if (!payload || typeof payload !== 'object') return
  const candidates: Array<Record<string, unknown>> = [payload as Record<string, unknown>]
  const nestedEntry = (payload as { entry?: unknown }).entry
  if (nestedEntry && typeof nestedEntry === 'object') {
    candidates.push(nestedEntry as Record<string, unknown>)
  }

  for (const obj of candidates) {
    if (typeof obj.device_id === 'string' && obj.device_id !== device.deviceId) {
      throw new CommandRejected('AUTHORIZATION', 'FORBIDDEN', 'device_id mismatch')
    }
    if (typeof obj.register_id === 'string' && obj.register_id !== device.registerId) {
      throw new CommandRejected('AUTHORIZATION', 'FORBIDDEN', 'register_id mismatch')
    }
    if (typeof obj.outlet_id === 'string' && obj.outlet_id !== device.outletId) {
      throw new CommandRejected('AUTHORIZATION', 'FORBIDDEN', 'outlet_id mismatch')
    }
  }
}

export function sanitizeDetail(text: string | undefined): string | null {
  if (!text) return null
  return text.slice(0, 500)
}

/**
 * Builds a DB-safe diagnostic string for `attention_item.detail` (shown to managers).
 * Never uses `Error.message` directly: Drizzle query errors embed SQL parameters
 * (customer names, phones, amounts) in their message. `serializeError` already redacts
 * those (NFR-OBS-002), so we reuse it and only keep type + sanitized message per cause level.
 */
export function safeFailureDetail(err: unknown): string {
  const parts: string[] = []
  let current: ReturnType<typeof serializeError> | undefined = serializeError(err)
  for (let depth = 0; current && depth < 3; depth += 1) {
    parts.push(`${current.type}: ${current.message}`)
    current = current.cause
  }
  return parts.join(' <- ')
}
