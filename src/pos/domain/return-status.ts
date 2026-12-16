import { cmpQty, parseQty } from '~/lib/kernel'

export type ReturnStatus = 'PARTIAL' | 'FULL'

/** Whether nothing, some, or all of an invoice has been returned on this device. */
export function returnStatusOf(
  saleLines: readonly { id: string; qty: string }[],
  returned: ReadonlyMap<string, { qty: string }>,
): ReturnStatus | null {
  if (!saleLines.some((l) => returned.has(l.id))) return null
  const full = saleLines.every((l) => {
    const r = returned.get(l.id)
    return r !== undefined && cmpQty(parseQty(r.qty), parseQty(l.qty)) >= 0
  })
  return full ? 'FULL' : 'PARTIAL'
}
