import type { InvoiceLookupResponse } from '~/lib/contracts/invoice-lookup'
import { businessDate, type Money, type OutletTimezone } from '~/lib/kernel'
import { runtimeIdGenerator as defaultIdGen } from '~/lib/runtime-id'
import { commitCreditNoteTransaction } from '../../data/credit-note.repo'
import {
  getOutlet,
  getOutletReceiptSetting,
  listRegisterPrefixes,
  listUoms,
} from '../../data/master.repo'
import { getMeta } from '../../data/meta.repo'
import { getUnackedFinalizeSaleCommandId } from '../../data/sale.repo'
import { getOpenShiftForRegister } from '../../data/shift.repo'
import type { SolvaDb } from '../../db/solva-db'
import type { CreditNoteLineRecord, CreditNoteRecord, CreditNoteRefundRecord } from '../../db/types'
import {
  buildCreditNote,
  CreateCreditNoteError,
  type CreditNoteDraftInput,
} from '../../domain/credit-note-draft'
import { effectivePrefix } from '../../domain/invoice-prefix'
import { checkReturnEligibility } from '../../domain/return-eligibility'
import { isOthersShift } from '../../domain/shift-access'
import { withResourceLock } from '../../locks/resource-lock'
import { trustedNowMs } from '../../session/device-state'
import { kickActiveSync } from '../../sync'
import { loadReturnSource } from './load-return-source'

export {
  CreateCreditNoteError,
  type CreateCreditNoteErrorCode,
  type CreditNoteReturnLineRequest,
} from '../../domain/credit-note-draft'

export interface CreateCreditNoteInput extends CreditNoteDraftInput {
  source:
    | { readonly kind: 'LOCAL'; readonly saleId: string }
    | { readonly kind: 'REMOTE'; readonly invoice: InvoiceLookupResponse }
}

export interface CreateCreditNoteResult {
  creditNote: CreditNoteRecord
  lines: CreditNoteLineRecord[]
  refunds: CreditNoteRefundRecord[]
  totalRefund: Money
}

export async function createCreditNote(
  db: SolvaDb,
  input: CreateCreditNoteInput,
  deps: { nowMs?: () => number; newId?: () => string } = {},
): Promise<CreateCreditNoteResult> {
  if (!input.reasonCode.trim()) {
    throw new CreateCreditNoteError('REASON_REQUIRED', 'Return reason is required')
  }
  if (input.lines.length === 0) {
    throw new CreateCreditNoteError('EMPTY_RETURN', 'Select at least one item to return')
  }

  const device = await getMeta(db, 'device')
  if (!device) {
    throw new CreateCreditNoteError('DEVICE_NOT_PAIRED', 'Device is not paired')
  }

  return withResourceLock({
    tenantId: device.tenant_id,
    deviceId: device.device_id,
    name: `finalize:${device.register_id}`,
    fn: async () => {
      const [outlet, clock, receiptSetting, prefixes, uoms, openShift] = await Promise.all([
        getOutlet(db, device.outlet_id),
        getMeta(db, 'clock'),
        getOutletReceiptSetting(db, device.outlet_id),
        listRegisterPrefixes(db, device.register_id),
        listUoms(db),
        getOpenShiftForRegister(db, device.register_id),
      ])

      if (!outlet) {
        throw new CreateCreditNoteError('DEVICE_NOT_PAIRED', 'Outlet missing')
      }

      // Every return needs an open shift, whatever the refund method (BR-SHF-010).
      const shift = openShift
      if (!shift) {
        throw new CreateCreditNoteError(
          'SHIFT_REQUIRED',
          'A return requires an open shift on this register',
        )
      }
      if (isOthersShift(openShift, input.staffId)) {
        throw new CreateCreditNoteError('SHIFT_NOT_OWNED', 'Another member owns the open shift')
      }

      const nowMs = (deps.nowMs ?? Date.now)()
      const offsetMs = clock?.offset_ms ?? 0
      const maxSeenMs = clock ? Date.parse(clock.max_seen_time) || 0 : 0
      const occurredAt = new Date(
        trustedNowMs({ nowMs, clockOffsetMs: offsetMs, maxSeenMs }),
      ).toISOString()
      const createdAtDevice = new Date(nowMs).toISOString()
      const bDate = businessDate(
        occurredAt,
        outlet.timezone as OutletTimezone,
        outlet.day_cutoff_time,
      )
      const source = await loadReturnSource(db, input.source)

      const eligibility = checkReturnEligibility({
        invoiceStatus: source.sale.status,
        invoiceBusinessDate: source.sale.businessDate,
        todayBusinessDate: bDate,
      })
      if (!eligibility.ok) {
        throw new CreateCreditNoteError(
          eligibility.reason,
          eligibility.reason === 'INVOICE_VOIDED'
            ? 'Voided invoice cannot be returned'
            : 'Invoice is outside the 3-month return window',
        )
      }

      const prefixRow = effectivePrefix(prefixes, bDate)
      if (!prefixRow) {
        throw new CreateCreditNoteError(
          'PREFIX_NOT_CONFIGURED',
          `Credit note prefix missing for ${bDate}`,
        )
      }

      const draft = buildCreditNote(input, source, {
        device,
        shiftId: shift.id,
        outletTimezone: outlet.timezone as OutletTimezone,
        clockOffsetMs: offsetMs,
        occurredAt,
        createdAtDevice,
        businessDate: bDate,
        prefix: prefixRow.invoice_prefix,
        receiptLocale: receiptSetting?.receipt_locale,
        uoms,
        newId: deps.newId ?? (() => defaultIdGen.newId()),
      })

      const unackedOrigSaleCmdId = await getUnackedFinalizeSaleCommandId(db, source.sale.id)

      const committed = await commitCreditNoteTransaction(db, {
        creditNote: draft.creditNote,
        lines: draft.lines,
        refunds: draft.refunds,
        payload: draft.payload,
        auditCommandId: draft.auditCommandId,
        auditPayload: draft.auditPayload,
        printJob: draft.printJob,
        cnPrefix: prefixRow.invoice_prefix,
        cnPeriod: draft.cnPeriod,
        registerId: device.register_id,
        createdAtDevice,
        dependsOnCommandIds: unackedOrigSaleCmdId ? [unackedOrigSaleCmdId] : [],
      })

      kickActiveSync('manual')

      return {
        creditNote: committed,
        lines: draft.lines,
        refunds: draft.refunds,
        totalRefund: draft.totalRefund,
      }
    },
  })
}
