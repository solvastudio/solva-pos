import type { TFunction } from 'i18next'

interface ErrorBody {
  error?: { code?: string }
  retry_after_minutes?: number
}

/**
 * Message for a failed credential form (login, join, reset). Only a real rejection shows `invalidKey`:
 * an unreachable or failing server must not read as a wrong password or code.
 * `response` is null when the request never got an answer.
 */
export function authFormError(
  t: TFunction,
  response: Pick<Response, 'status'> | null,
  body: ErrorBody | null,
  invalidKey: 'auth.login.invalid' | 'platform.login.invalid' | 'sys.code.invalid',
): string {
  if (!response) return t('error.TIMEOUT.action')
  if (response.status === 429 && body?.error?.code === 'RATE_LIMITED') {
    const minutes =
      typeof body.retry_after_minutes === 'number' && body.retry_after_minutes >= 1
        ? body.retry_after_minutes
        : 1
    return t('error.RATE_LIMITED.actionMinutes', { menit: minutes })
  }
  if (response.status >= 500) return t('error.DB_UNAVAILABLE.action')
  return t(invalidKey)
}
