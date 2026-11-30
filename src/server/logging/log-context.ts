import '@tanstack/react-start/server-only'
import { AsyncLocalStorage } from 'node:async_hooks'

export interface LogContext {
  reqId: string
  tenantId?: string
  userId?: string
  deviceId?: string
  registerId?: string
  commandId?: string
  jobId?: string
  parentReqId?: string
  env: string
  appVersion?: string
  schemaVersion?: number
  /** Client IP of an authenticated admin request. Used by audit only; never written to logs. */
  clientIp?: string
  userAgent?: string
  /** Set to 'ADMIN' once an admin request is authenticated; audit uses it as the default channel. */
  auditChannel?: 'ADMIN'
}

const storage = new AsyncLocalStorage<LogContext>()

export function runWithContext<T>(ctx: LogContext, fn: () => T): T {
  return storage.run(ctx, fn)
}

export function getContext(): LogContext | undefined {
  return storage.getStore()
}

export function setContextField<K extends keyof LogContext>(key: K, value: LogContext[K]): void {
  const store = storage.getStore()
  if (store) {
    store[key] = value
  }
}
