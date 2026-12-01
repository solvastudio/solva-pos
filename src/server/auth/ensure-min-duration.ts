/**
 * Resolves once at least `minMs` milliseconds have elapsed since `startedAt`
 * (a `performance.now()` value). Used to keep failure responses uniform in time.
 */
export async function ensureMinDuration(startedAt: number, minMs: number): Promise<void> {
  if (minMs <= 0) return
  for (;;) {
    const remaining = minMs - (performance.now() - startedAt)
    if (remaining <= 0) return
    await new Promise((resolve) => setTimeout(resolve, Math.ceil(remaining)))
  }
}
