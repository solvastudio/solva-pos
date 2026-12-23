import { createStore } from 'zustand/vanilla'
import { logClientError } from '~/lib/client-errors/report-schema'

/** Set when data a screen needs could not be loaded; the cashier layout then offers a reload. */
export const loadFailureStore = createStore<{ refLocal: string | null }>(() => ({ refLocal: null }))

/** For side features (printer, service worker, updates) that must never get in the cashier's way. */
export function logLoadFailure(error: unknown): string {
  return logClientError({
    code: 'APP_ERROR',
    stack: error instanceof Error ? (error.stack ?? error.message) : String(error),
    ctx: { surface: 'pos-load' },
  }).ref_local
}

export function reportLoadFailure(error: unknown): void {
  loadFailureStore.setState({ refLocal: logLoadFailure(error) })
}
