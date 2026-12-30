import { logClientError } from '~/lib/client-errors/report-schema'
import { isQuotaExceededError } from '~/pos/maintenance/storage'

/** Error codes the cashier can act on. Anything else gets the screen's own general message. */
const KEY_BY_CODE = {
  BILL_NOT_FOUND: 'pos.error.billClosed',
  BILL_CLOSED: 'pos.error.billClosed',
  CANNOT_EDIT: 'pos.error.billCannotEdit',
  ITEM_NOT_FOUND: 'pos.error.itemGone',
  TABLE_NOT_FOUND: 'pos.error.tableGone',
  SHIFT_REQUIRED: 'pos.shift.bannerRequiredTitle',
  SHIFT_NOT_OPEN: 'pos.shift.bannerRequiredTitle',
  SHIFT_NOT_OWNED: 'pos.error.shiftNotOwned',
  COUNT_LOCKED: 'pos.error.countLocked',
} as const

/**
 * Logs a failed cashier action and returns the i18n key to show for it. Error messages in the code
 * are English and written for developers, so they are never shown.
 */
export function reportActionError<F extends string>(error: unknown, fallbackKey: F) {
  logClientError({
    code: 'APP_ERROR',
    stack: error instanceof Error ? (error.stack ?? error.message) : String(error),
    ctx: { surface: 'pos-action' },
  })
  if (isQuotaExceededError(error)) return 'pos.pay.errorStorageFull' as const
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && Object.hasOwn(KEY_BY_CODE, code)
    ? KEY_BY_CODE[code as keyof typeof KEY_BY_CODE]
    : fallbackKey
}
