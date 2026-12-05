import '@tanstack/react-start/server-only'

/** Large CSV imports (up to 50,000 rows, NFR-PERF-008) need a longer per-statement timeout. */
export const IMPORT_TX_OPTIONS = { statementTimeoutMs: 60_000 } as const
