import { APP_VERSION } from '~/lib/app-version'
import {
  HEADER_APP_VERSION,
  HEADER_SCHEMA_VERSION,
  HEADER_SYNC_PROTOCOL,
  SCHEMA_VERSION,
  SYNC_PROTOCOL_VERSION,
  type ReleaseBlock,
} from '~/lib/contracts'
import { getMeta, setMeta } from '../data/meta.repo'
import type { SolvaDb } from '../db/solva-db'
import type { SyncClock } from './clock'

export type DeviceAuthFailureCode =
  | 'UNAUTHORIZED'
  | 'DEVICE_REVOKED'
  | 'CREDENTIAL_EXPIRED'
  | 'TENANT_SUSPENDED'
  | 'FORBIDDEN'

/** Server answers after which this device must stop syncing until it is paired again. */
export type TerminalAuthLockCode =
  | 'DEVICE_REVOKED'
  | 'CREDENTIAL_EXPIRED'
  | 'TENANT_SUSPENDED'
  | 'UNAUTHORIZED'

export type DeviceResult<T> =
  | { kind: 'ok'; data: T; serverTimeMs?: number; rttMs: number }
  | { kind: 'rate_limited'; retryAfterMs: number }
  | { kind: 'network' }
  | { kind: 'timeout' }
  | { kind: 'server_error'; status: number; code?: string }
  | { kind: 'auth'; code: DeviceAuthFailureCode }
  | { kind: 'update_required'; release?: ReleaseBlock | null }
  | { kind: 'invalid' }

export interface DeviceFetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: unknown
  timeoutMs?: number
  db: SolvaDb
  fetch?: typeof fetch
  nowMs?: () => number
  perfNow?: () => number
  clock?: SyncClock | null
  onTerminalAuthLock?: (code: TerminalAuthLockCode) => void
}

const KNOWN_AUTH_CODES = new Set<DeviceAuthFailureCode>([
  'UNAUTHORIZED',
  'DEVICE_REVOKED',
  'CREDENTIAL_EXPIRED',
  'TENANT_SUSPENDED',
  'FORBIDDEN',
])

function parseRetryAfterMs(headerVal: string | null): number {
  if (!headerVal) return 30_000
  const asSeconds = Number(headerVal.trim())
  if (Number.isFinite(asSeconds) && asSeconds >= 0) {
    return Math.max(1_000, Math.round(asSeconds * 1_000))
  }
  const asDate = Date.parse(headerVal)
  if (Number.isFinite(asDate)) {
    return Math.max(1_000, asDate - Date.now())
  }
  return 30_000
}

function parseServerTimeMs(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw
  }
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

async function persistSyncFlag(
  db: SolvaDb,
  patch: Partial<{
    revoked: boolean
    credential_expired: boolean
    tenant_suspended: boolean
    unauthorized: boolean
    update_required: boolean
    server_max_schema: number
    server_behind: boolean
  }>,
): Promise<void> {
  const prev = (await getMeta(db, 'sync_flags')) ?? {}
  await setMeta(db, 'sync_flags', { ...prev, ...patch })
}

function mapReleaseBlock(release: ReleaseBlock) {
  return {
    app_version: release.min_supported_app_version ?? release.latest,
    schema_version: release.min_supported_schema_version,
    is_mandatory: release.is_mandatory,
    latest: release.latest,
    accept_previous_until: release.accept_previous_until,
    max_schema_version: release.max_schema_version,
  }
}

/** The app error code in a `{ error: { code } }` body; undefined for anything else (e.g. a proxy HTML page). */
function readErrorCode(body: unknown): string | undefined {
  if (!body || typeof body !== 'object' || !('error' in body)) return undefined
  const error = body.error
  if (!error || typeof error !== 'object') return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

function buildRequestInit(credential: string, options: DeviceFetchOptions): RequestInit {
  const headers = new Headers({
    Authorization: `Bearer ${credential}`,
    [HEADER_APP_VERSION]: APP_VERSION,
    [HEADER_SCHEMA_VERSION]: String(SCHEMA_VERSION),
    [HEADER_SYNC_PROTOCOL]: String(SYNC_PROTOCOL_VERSION),
  })
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json')
  }
  const canTimeOut =
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
  return {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.timeoutMs && canTimeOut ? AbortSignal.timeout(options.timeoutMs) : undefined,
  }
}

/** HTTP 426: this app version is too old to sync. */
async function handleUpdateRequired(db: SolvaDb, body: unknown): Promise<DeviceResult<never>> {
  const release =
    body && typeof body === 'object' && 'release' in body
      ? ((body as { release?: ReleaseBlock | null }).release ?? null)
      : null
  if (release) {
    await setMeta(db, 'min_supported', mapReleaseBlock(release))
  }
  await persistSyncFlag(db, { update_required: true })
  return { kind: 'update_required', release }
}

/** Sync flag to set for each auth code after which the device must be paired again. */
const TERMINAL_LOCK_FLAG = {
  DEVICE_REVOKED: 'revoked',
  CREDENTIAL_EXPIRED: 'credential_expired',
  TENANT_SUSPENDED: 'tenant_suspended',
  // The server does not know this credential (e.g. its device row is gone): retrying can never succeed.
  UNAUTHORIZED: 'unauthorized',
} as const satisfies Record<TerminalAuthLockCode, string>

/** HTTP 401/403. */
async function handleAuthFailure(
  status: number,
  body: unknown,
  options: DeviceFetchOptions,
): Promise<DeviceResult<never>> {
  const code = readErrorCode(body) as DeviceAuthFailureCode | undefined
  // Missing app error code (e.g. proxy/WAF HTML 401/403) is treated as transient per §C.
  if (!code || !KNOWN_AUTH_CODES.has(code)) {
    return { kind: 'server_error', status }
  }
  if (code !== 'FORBIDDEN') {
    await persistSyncFlag(options.db, { [TERMINAL_LOCK_FLAG[code]]: true })
    options.onTerminalAuthLock?.(code)
  }
  return { kind: 'auth', code }
}

/** Turns a non-2xx response (other than 429) into a result, setting sync flags where the status demands it. */
async function handleFailedResponse(
  status: number,
  body: unknown,
  options: DeviceFetchOptions,
): Promise<DeviceResult<never>> {
  if (status === 426) return handleUpdateRequired(options.db, body)
  if (status === 401 || status === 403) return handleAuthFailure(status, body, options)
  if (status === 400 || status === 422) return { kind: 'invalid' }
  return { kind: 'server_error', status, code: readErrorCode(body) }
}

/** Stores the release and schema information the server adds to successful responses. */
async function storeServerVersionInfo(db: SolvaDb, record: Record<string, unknown>): Promise<void> {
  if ('release' in record && record.release && typeof record.release === 'object') {
    const release = record.release as ReleaseBlock
    await setMeta(db, 'min_supported', mapReleaseBlock(release))
    const schemaStillSupported = SCHEMA_VERSION >= release.min_supported_schema_version
    await persistSyncFlag(db, {
      update_required: !schemaStillSupported,
      ...(typeof release.max_schema_version === 'number'
        ? {
            server_max_schema: release.max_schema_version,
            server_behind: release.max_schema_version < SCHEMA_VERSION,
          }
        : {}),
    })
  }

  if (typeof record.max_schema_version === 'number' && record.max_schema_version > 0) {
    await persistSyncFlag(db, {
      server_max_schema: record.max_schema_version,
      server_behind: record.max_schema_version < SCHEMA_VERSION,
    })
  }
}

/**
 * Authenticated device HTTP client attaching Bearer credential & version headers,
 * updating clock samples, release metadata, and auth/schema sync flags automatically.
 */
export async function deviceFetch<T>(
  path: string,
  options: DeviceFetchOptions,
): Promise<DeviceResult<T>> {
  const fetchFn = options.fetch ?? globalThis.fetch
  const nowMs = options.nowMs ?? (() => Date.now())
  const perfNow =
    options.perfNow ??
    (() => (typeof performance !== 'undefined' ? performance.now() : nowMs()))

  const device = await getMeta(options.db, 'device')
  if (!device) {
    return { kind: 'auth', code: 'UNAUTHORIZED' }
  }

  const init = buildRequestInit(device.credential, options)
  const tSendWall = nowMs()
  const pStart = perfNow()
  let res: Response

  try {
    res = await fetchFn(path, init)
  } catch (err) {
    const name = err instanceof Error ? err.name : ''
    if (name === 'TimeoutError' || name === 'AbortError') {
      return { kind: 'timeout' }
    }
    return { kind: 'network' }
  }

  const rttMs = Math.max(0, perfNow() - pStart)

  if (res.status === 429) {
    return {
      kind: 'rate_limited',
      retryAfterMs: parseRetryAfterMs(res.headers.get('Retry-After')),
    }
  }

  let body: unknown
  try {
    body = await res.json()
  } catch {
    body = null
  }

  if (!res.ok) {
    return handleFailedResponse(res.status, body, options)
  }

  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  const serverTimeMs = parseServerTimeMs(record.server_time)
  if (serverTimeMs !== undefined && options.clock) {
    await options.clock.recordSample({
      tSendDeviceMs: tSendWall,
      rttMs,
      serverTimeMs,
    })
  }
  await storeServerVersionInfo(options.db, record)

  return {
    kind: 'ok',
    data: body as T,
    serverTimeMs,
    rttMs,
  }
}
