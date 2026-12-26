import { useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from 'react'
import { grPpnTriggerKey, suggestGrFormPpn, type GrFormState } from './gr-form-state'

export interface GrPpnInput {
  readonly state: GrFormState
  readonly setState: Dispatch<SetStateAction<GrFormState>>
  /** Supplier a form state is billed to, including the preselected default. */
  readonly supplierOf: (s: GrFormState) => string
  readonly suppliers: readonly { readonly id: string; readonly isPkp: boolean }[]
  /** Tax context of `state.outletId`; `loaded` is false until it has arrived. */
  readonly outlet: { readonly isPkp: boolean; readonly ppnRate: string | null; readonly loaded: boolean }
  readonly taxableBySku: ReadonlyMap<string, boolean>
  readonly skusLoading: boolean
}

/** Fills the PPN amount with the suggestion whenever something it depends on changes; manual edits stay until then. */
export function useGrPpn({ state, setState, supplierOf, suppliers, outlet, taxableBySku, skusLoading }: GrPpnInput) {
  const { isPkp, ppnRate } = outlet
  const supplierId = supplierOf(state)
  const supplierIsPkp = suppliers.find((s) => s.id === supplierId)?.isPkp ?? false

  const suggestedPpn = useMemo(
    () => (supplierIsPkp ? (skusLoading ? null : suggestGrFormPpn(state, { isPkp, taxableBySku, rate: ppnRate })) : 0),
    [supplierIsPkp, skusLoading, state, isPkp, taxableBySku, ppnRate],
  )
  const triggerKey = grPpnTriggerKey(state, supplierId)
  const lastTriggerKey = useRef(triggerKey)
  // A new unsaved form (also a copy) takes the suggestion once it can be computed; an opened draft keeps its stored PPN.
  const ppnPending = useRef(state.id === null)
  useEffect(() => {
    if (triggerKey !== lastTriggerKey.current) {
      lastTriggerKey.current = triggerKey
      ppnPending.current = true
    }
    if (!ppnPending.current || suggestedPpn === null) return
    ppnPending.current = false
    if ((state.ppnAmount ?? 0) !== suggestedPpn) {
      setState((cur) => ({ ...cur, ppnAmount: suggestedPpn === 0 ? null : suggestedPpn }))
    }
  }, [triggerKey, suggestedPpn, state.ppnAmount, setState])

  // Apply the PPN suggestion inside the same state transition whenever context is ready so the input and
  // hint never render one frame behind trigger edits (causing layout bounce). Keep the effect for async context loads.
  const applySuggestedPpn = (cur: GrFormState, next: GrFormState): GrFormState => {
    const nextSup = supplierOf(next)
    if (grPpnTriggerKey(next, nextSup) === grPpnTriggerKey(cur, supplierOf(cur))) return next
    const nextIsPkpSupplier = suppliers.find((s) => s.id === nextSup)?.isPkp ?? false
    if (nextIsPkpSupplier && (next.outletId !== state.outletId || !outlet.loaded)) return next
    if (nextIsPkpSupplier && skusLoading) return next
    const sug = nextIsPkpSupplier ? suggestGrFormPpn(next, { isPkp, taxableBySku, rate: ppnRate }) : 0
    if (sug === null) return next
    return (next.ppnAmount ?? 0) === sug ? next : { ...next, ppnAmount: sug === 0 ? null : sug }
  }

  return { supplierIsPkp, suggestedPpn, applySuggestedPpn }
}
