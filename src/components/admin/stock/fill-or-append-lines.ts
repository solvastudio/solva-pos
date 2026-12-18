/**
 * Puts picked SKUs on a document: each empty line (per `isEmpty`) is filled first, the rest are appended.
 * The pickers add every item in its base unit with no quantity yet.
 */
export function fillOrAppendLines<L, P>(
  lines: readonly L[],
  picked: readonly P[],
  isEmpty: (line: L) => boolean,
  fill: (line: L, pick: P) => L,
  make: (pick: P) => L,
): L[] {
  const queue = [...picked]
  const out = lines.map((l) => {
    const next = queue[0]
    if (next === undefined || !isEmpty(l)) return l
    queue.shift()
    return fill(l, next)
  })
  for (const p of queue) out.push(make(p))
  return out
}
