import { addQty, cmpQty, normalizeQty, parseQty, subQty, type Qty } from '~/lib/kernel'

/**
 * Applies a +/- step to a return-quantity draft with decimal arithmetic (never floats),
 * clamped to [0, max]. An empty or unparsable draft counts as 0.
 */
export function stepReturnQty(draft: string, delta: number, max: Qty): Qty {
  let current: Qty
  try {
    current = parseQty(draft.trim() || '0')
  } catch {
    current = parseQty('0')
  }
  const step = parseQty(String(Math.abs(delta)))
  const next = delta > 0 ? addQty(current, step) : subQty(current, step)
  const zero = parseQty('0')
  if (cmpQty(next, zero) < 0) return zero
  if (cmpQty(next, max) > 0) return normalizeQty(max)
  return normalizeQty(next)
}
