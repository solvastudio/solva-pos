import { isNotFound, isRedirect } from '@tanstack/react-router'
import { createMiddleware } from '@tanstack/react-start'
import type { MutationActionResult } from '~/modules/identity/shared'
import { createLogger } from '~/server/log'
import { getContext } from '~/server/logging/log-context'
import { newRefId } from '~/server/logging/log-time'
import { toPublicError } from '~/server/public-error'

const log = createLogger('fn')

// Set by `publicErrorMiddleware` on the server. This module is also in the client bundle, so `log` may only
// appear inside `.server()`: anywhere else the server logger is imported in the browser and the page stays blank.
let logUnkeyedRejection: (reason: string) => void = () => {}

export const publicErrorMiddleware = createMiddleware({ type: 'function' }).server(
  async ({ next }) => {
    logUnkeyedRejection = (reason) => log.warn({ reason }, 'validation rejected without an i18n key')
    try {
      return await next()
    } catch (err: unknown) {
      if (isRedirect(err) || isNotFound(err) || err instanceof Response) {
        throw err
      }
      const reqId = getContext()?.reqId ?? newRefId()
      const pub = toPublicError(err, reqId)
      log.error({ err, publicCode: pub.code }, 'server function failed')
      const out = new Error(pub.message)
      delete out.stack
      throw out
    }
  },
)

/**
 * Structural check instead of `instanceof AppError`: this module is also loaded by the client bundle
 * (it exports `publicErrorMiddleware` for server-function definitions), where server-only modules such
 * as `~/server/error-classify` are replaced by empty mocks, so importing `AppError` here breaks the
 * browser module graph in dev ("does not provide an export named 'AppError'").
 * OUTLET_IN_OPERATION is surfaced the same way so forms can show the reason.
 */
function isValidationFailed(
  err: unknown,
): err is Error & { code: 'VALIDATION_FAILED' | 'OUTLET_IN_OPERATION' } {
  if (!(err instanceof Error)) return false
  const code = (err as { code?: unknown }).code
  return code === 'VALIDATION_FAILED' || code === 'OUTLET_IN_OPERATION'
}

/** Reads optional i18n interpolation params from `AppError.meta.params` (string values only). */
function readErrorParams(err: Error): Record<string, string> | undefined {
  const meta = (err as { meta?: unknown }).meta
  if (!meta || typeof meta !== 'object') return undefined
  const params = (meta as { params?: unknown }).params
  if (!params || typeof params !== 'object') return undefined
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === 'string') out[k] = v
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * Wraps domain mutations so expected `VALIDATION_FAILED` i18n keys reach form handlers cleanly
 * while all unexpected or authorization errors continue flowing through `publicErrorMiddleware`.
 */
export async function runValidatedAction<T>(
  fn: () => Promise<T>,
): Promise<MutationActionResult<T>> {
  try {
    return { ok: true, data: await fn() }
  } catch (err: unknown) {
    if (isValidationFailed(err)) {
      // A message with spaces is an internal sentence, not an i18n key: show a neutral message, log the real one.
      const internal = err.message.includes(' ')
      if (internal) logUnkeyedRejection(err.message)
      const errorKey = internal ? 'admin.settings.actionRejected' : err.message
      const params = readErrorParams(err)
      return params ? { ok: false, errorKey, errorParams: params } : { ok: false, errorKey }
    }
    throw err
  }
}
