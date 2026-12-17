import { addQty, parseQty } from '~/lib/kernel'
import { getLocalNonCashRefunds, getLocalReturnedSumsBySaleLine } from '../../data/credit-note.repo'
import { getSaleById, getSaleWithDetails } from '../../data/sale.repo'
import type { SolvaDb } from '../../db/solva-db'
import {
  CreateCreditNoteError,
  type ReturnSourceSnapshot,
  type SourceSaleLine,
} from '../../domain/credit-note-draft'
import { defaultDispositionFor, nonCashTendersOf } from '../../domain/return-source'
import type { CreateCreditNoteInput } from './create-credit-note'

/**
 * Reads the invoice being returned together with what was already returned against it.
 * Call it inside the register lock: the screen's own figures may be older than another tab's return.
 */
export async function loadReturnSource(
  db: SolvaDb,
  input: CreateCreditNoteInput['source'],
): Promise<ReturnSourceSnapshot> {
  const lineById = new Map<string, SourceSaleLine>()

  if (input.kind === 'LOCAL') {
    const details = await getSaleWithDetails(db, input.saleId)
    if (!details) {
      throw new CreateCreditNoteError('INVOICE_NOT_FOUND', 'Original invoice not found')
    }
    const lineIds = details.lines.map((l) => l.id)
    const [priorMap, priorRefunds] = await Promise.all([
      getLocalReturnedSumsBySaleLine(db, lineIds),
      getLocalNonCashRefunds(db, lineIds),
    ])
    for (const l of details.lines) {
      const prev = priorMap.get(l.id)
      lineById.set(l.id, {
        id: l.id,
        uomId: l.uom_id,
        itemName: l.item_name,
        uomCode: l.uom_code,
        qty: l.qty,
        conversionFactor: l.conversion_factor,
        originalNet: l.line_net - l.bill_discount_alloc,
        originalSc: l.service_alloc,
        originalTax: l.tax_alloc,
        returnedQty: prev?.qty ?? '0',
        returnedNet: prev?.net ?? 0,
        returnedSc: prev?.sc ?? 0,
        returnedTax: prev?.tax ?? 0,
        defaultDisposition: defaultDispositionFor(l.product_type),
        lineKind: l.line_kind,
        taxCode: l.tax_code === 'PPN' || l.tax_code === 'PB1' ? l.tax_code : null,
      })
    }
    return {
      sale: {
        id: details.sale.id,
        invoiceNo: details.sale.invoice_no,
        businessDate: details.sale.business_date,
        status: details.sale.status,
        priceTaxMode: details.sale.price_tax_mode,
        cashRoundingUnit: details.sale.cash_rounding_unit as 0 | 100 | 500 | 1000,
        receiptLocale: details.sale.receipt_locale,
        originalTax: {
          tax_profile: details.sale.tax_profile,
          tax_rate: details.sale.tax_rate,
          ppn_rate: details.sale.ppn_rate,
          pb1_rate: details.sale.pb1_rate,
        },
      },
      lineById,
      tenders: nonCashTendersOf(details.payments, priorRefunds.byMethod),
    }
  }

  const remote = input.invoice
  // This device may have voided it since the invoice was read (e.g. in another tab).
  const status =
    (await getSaleById(db, remote.sale.id))?.status === 'VOID' ? 'VOID' : remote.sale.status
  // The invoice counts `credit_note_ids` (see fetchRemoteInvoice); add returns saved since then.
  const counted = new Set(remote.sale.credit_note_ids ?? [])
  const lineIds = remote.lines.map((l) => l.id)
  const [newer, newerRefunds] = await Promise.all([
    getLocalReturnedSumsBySaleLine(db, lineIds, counted),
    getLocalNonCashRefunds(db, lineIds, counted),
  ])
  const refunded = new Map(newerRefunds.byMethod)
  for (const r of remote.sale.refunded_non_cash ?? []) {
    refunded.set(r.method_id, (refunded.get(r.method_id) ?? 0) + r.amount)
  }
  for (const l of remote.lines) {
    const extra = newer.get(l.id)
    lineById.set(l.id, {
      id: l.id,
      uomId: l.uom_id,
      itemName: l.item_name,
      uomCode: l.uom_code,
      qty: l.qty,
      conversionFactor: l.conversion_factor,
      originalNet: l.line_net - l.bill_discount_alloc,
      originalSc: l.service_alloc,
      originalTax: l.tax_alloc,
      returnedQty: addQty(parseQty(l.returned_so_far.qty), parseQty(extra?.qty ?? '0')),
      returnedNet: l.returned_so_far.net + (extra?.net ?? 0),
      returnedSc: l.returned_so_far.sc + (extra?.sc ?? 0),
      returnedTax: l.returned_so_far.tax + (extra?.tax ?? 0),
      defaultDisposition: l.disposition_default,
      lineKind: l.line_kind,
      taxCode: l.tax_code,
    })
  }
  return {
    sale: {
      id: remote.sale.id,
      invoiceNo: remote.sale.invoice_no,
      businessDate: remote.sale.business_date,
      status,
      priceTaxMode: remote.sale.price_tax_mode,
      cashRoundingUnit: remote.sale.cash_rounding_unit,
      receiptLocale: remote.sale.receipt_locale,
      // Absent when an older server answers: the receipt then prints one tax row.
      originalTax:
        remote.sale.tax_profile && remote.sale.tax_rate != null
          ? {
              tax_profile: remote.sale.tax_profile,
              tax_rate: remote.sale.tax_rate,
              ppn_rate: remote.sale.ppn_rate ?? undefined,
              pb1_rate: remote.sale.pb1_rate ?? undefined,
            }
          : undefined,
    },
    lineById,
    tenders: nonCashTendersOf(remote.sale.payments, refunded),
  }
}
