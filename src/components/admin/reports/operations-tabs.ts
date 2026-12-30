import type { TabRule } from '~/lib/admin-nav/tabs'

export const OPERATIONS_TAB_IDS = [
  'staleHarga',
  'itemNonaktifTarifBeda',
  'selisihHitung',
  'nomorKonflik',
  'voidDenganRetur',
  'gapInvoice',
  'attention',
  'itemTidakTersedia',
  'tanpaResep',
  'openPrice',
  'orphanBills',
  'duplicateBills',
  'fnbOnRetail',
  'inactiveShifts',
] as const

export type OperationsTabId = (typeof OPERATIONS_TAB_IDS)[number]

export interface OperationsTabInput {
  /** The tenant's business type uses F&B bills. */
  fnbEnabled: boolean
  /** Number of F&B-on-retail rows; `undefined` while the report has not loaded. */
  fnbOnRetailCount: number | undefined
  /** Number of shifts opened on inactive units; `undefined` while the report has not loaded. */
  inactiveShiftCount: number | undefined
}

/** Tab rules in display order. Every tab uses the page permission, so none is permission-gated. */
export function buildOperationsTabRules(
  input: OperationsTabInput,
): readonly TabRule<OperationsTabId>[] {
  return OPERATIONS_TAB_IDS.map((id): TabRule<OperationsTabId> => {
    if (id === 'orphanBills' || id === 'duplicateBills') return { id, applicable: input.fnbEnabled }
    if (id === 'fnbOnRetail') {
      return { id, applicable: input.fnbOnRetailCount === undefined || input.fnbOnRetailCount > 0 }
    }
    if (id === 'inactiveShifts') {
      return {
        id,
        applicable: input.inactiveShiftCount === undefined || input.inactiveShiftCount > 0,
      }
    }
    return { id }
  })
}
