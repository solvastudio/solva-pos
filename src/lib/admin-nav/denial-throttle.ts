/**
 * Returns a check that lets the first call per key through and swallows repeats inside the window,
 * so reloading the access denied page cannot flood the operational log.
 *
 * shortcut: state is per process, so each server process may log once per window; fine for a log
 * line, move it to shared storage only if the line ever drives an alert.
 */
export function createDenialThrottle(windowMs: number, maxKeys = 1000) {
  const lastSeen = new Map<string, number>()

  return (key: string, nowMs: number): boolean => {
    const last = lastSeen.get(key)
    if (last !== undefined && nowMs - last < windowMs) return false

    if (lastSeen.size >= maxKeys) {
      for (const [k, at] of lastSeen) {
        if (nowMs - at >= windowMs) lastSeen.delete(k)
      }
      // Still full of recent keys: start over rather than grow without bound.
      if (lastSeen.size >= maxKeys) lastSeen.clear()
    }
    lastSeen.set(key, nowMs)
    return true
  }
}
