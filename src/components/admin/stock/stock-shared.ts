import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { addQty, parseQty } from '~/lib/kernel'
import { listOutletOptionsFn } from '~/functions/identity/org.fn'
import { listSkuOptionsFn, listTransferDestinationsFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'

/** Outlet display name; `fallback` is shown when the outlet is not in the list (defaults to the raw id). */
export function formatOutletName(
  outlets: readonly { id: string; code: string; name: string }[],
  id: string,
  fallback = id,
): string {
  const outlet = outlets.find((o) => o.id === id)
  return outlet ? outlet.name || outlet.code : fallback
}

export function todayIso(): string {
  return new Date().toLocaleDateString('en-CA')
}

/** Money input: digits only, converted to an integer rupiah amount. */
export function parseMoneyInput(raw: string): number | null {
  const digits = raw.replace(/[^\d]/g, '')
  if (digits.length === 0) return null
  return Number(digits)
}

export function useStockInvalidate() {
  const queryClient = useQueryClient()
  const { slug } = useCurrentTenant()
  return () => queryClient.invalidateQueries({ queryKey: ['admin', slug, 'stock'] })
}

export function useOutletOptions() {
  const { slug } = useCurrentTenant()
  const query = useQuery({ queryKey: ['admin', slug, 'outlet-options'], queryFn: () => listOutletOptionsFn() })
  return query.data ?? []
}

/** Active outlets a transfer may be sent to; not limited to the actor's own outlets. */
export function useTransferDestinations() {
  const { slug } = useCurrentTenant()
  const query = useQuery({
    queryKey: ['admin', slug, 'stock', 'transfer-destinations'],
    queryFn: () => listTransferDestinationsFn(),
  })
  return query.data ?? []
}

/** Stock document SKU options; `stockableOnly` drops F&B menu SKUs for GR and transfer (BR-CAT-045). */
export function useSkuOptions(opts: { stockableOnly?: boolean } = {}) {
  const { slug } = useCurrentTenant()
  const query = useQuery({ queryKey: ['admin', slug, 'stock', 'skus'], queryFn: () => listSkuOptionsFn() })
  return useMemo(() => {
    const all = query.data ?? []
    return opts.stockableOnly ? all.filter((s) => s.productType !== 'MENU_FNB') : all
  }, [query.data, opts.stockableOnly])
}

export interface GrDraftLine {
  skuId: string
  /** Unit chosen by a scan; empty string = the SKU's base unit. */
  uomId: string
  /** Code of `uomId` for display; empty when `uomId` is empty. */
  uomCode: string
  qty: string
  lineValue: string
}

export const EMPTY_GR_LINE: GrDraftLine = { skuId: '', uomId: '', uomCode: '', qty: '', lineValue: '' }

/** True when a scan adds to the current unit; an empty unit id means the base unit picked by hand. */
export function scanMatchesUnit(currentUomId: string, match: { uomId: string; isBase: boolean }): boolean {
  return currentUomId ? currentUomId === match.uomId : match.isBase
}

/** Adds one scanned unit to a typed quantity; null when the typed text is not a valid quantity. */
export function addOneScanQty(current: string): string | null {
  try {
    const base = current.trim() === '' ? parseQty('0') : parseQty(current.trim())
    return addQty(base, parseQty('1'))
  } catch {
    return null
  }
}
