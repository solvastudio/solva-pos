import { businessDate, type LocaleId, type OutletTimezone } from '~/lib/kernel'
import { getLocalBillWithItems } from '../data/bill.repo'
import { loadBillTaxLookup } from '../data/bill-tax.repo'
import { listCashMovementsForShift } from '../data/cash-movement.repo'
import { getCreditNoteWithDetails, listCreditNoteRefundsForShift } from '../data/credit-note.repo'
import {
  getOutlet,
  getOutletReceiptSetting,
  listActiveStaff,
  listRegisters,
} from '../data/master.repo'
import { getMeta } from '../data/meta.repo'
import { getSaleWithDetails, listSalePaymentsForShift, listSalesForShift } from '../data/sale.repo'
import { getShiftById } from '../data/shift.repo'
import { getTableById } from '../data/table.repo'
import type { SolvaDb } from '../db/solva-db'
import type { MetaValueMap, OutletReceiptSettingRecord, OutletRecord, PrintJobRecord, CashMasterRecord } from '../db/types'
import { computeBillTotals } from '../domain/bill-totals'
import { buildConfigSnapshot } from '../domain/config-snapshot'
import { computeLocalShiftRecap } from '../domain/local-shift-recap'
import { buildPrebillDoc } from './prebill'
import { buildCreditNoteReceipt, buildReceipt, buildShiftOpening, buildShiftRecap, buildTestPage } from './receipt-builder'
import type { ReceiptDoc } from './receipt-doc'

/** The document of a job cannot be built; the message is the reason code. */
export class PrintDocError extends Error {}

/** Device master data shared by every printed document. */
interface PrintContext {
  readonly db: SolvaDb
  readonly job: PrintJobRecord
  readonly columns: 32 | 48
  readonly locale: LocaleId
  readonly outlet: OutletRecord
  readonly receiptSetting: OutletReceiptSettingRecord | null
  readonly register: CashMasterRecord | undefined
  readonly staffName: (staffId: string) => string
}

async function testPageDoc(
  db: SolvaDb,
  device: MetaValueMap['device'] | null | undefined,
  locale: LocaleId,
  columns: 32 | 48,
): Promise<ReceiptDoc> {
  const outlet = device ? await getOutlet(db, device.outlet_id) : null
  const regs = device ? await listRegisters(db, device.outlet_id) : []
  return buildTestPage({
    locale,
    paperWidthMm: columns === 48 ? 80 : 58,
    columns,
    outletName: outlet?.name,
    registerCode: regs.find((r) => r.id === device?.register_id)?.code,
  })
}

async function shiftOpeningDoc(ctx: PrintContext): Promise<ReceiptDoc | null> {
  const shift = await getShiftById(ctx.db, ctx.job.entity_id)
  if (!shift) return null
  return buildShiftOpening({
    shift,
    outlet: ctx.outlet,
    registerCode: ctx.register?.code ?? '',
    cashierName: ctx.staffName(shift.opened_by),
    locale: ctx.locale,
  })
}

async function shiftRecapDoc(ctx: PrintContext): Promise<ReceiptDoc | null> {
  const shift = await getShiftById(ctx.db, ctx.job.entity_id)
  if (!shift) return null
  const [sales, salePayments, cashMovements, creditNoteRefunds] = await Promise.all([
    listSalesForShift(ctx.db, shift.id),
    listSalePaymentsForShift(ctx.db, shift.id),
    listCashMovementsForShift(ctx.db, shift.id),
    listCreditNoteRefundsForShift(ctx.db, shift.id),
  ])
  return buildShiftRecap({
    shift,
    recap: computeLocalShiftRecap({ shift, sales, salePayments, cashMovements, creditNoteRefunds }),
    outlet: ctx.outlet,
    closerName:
      shift.closed_by && shift.closed_by !== shift.opened_by
        ? ctx.staffName(shift.closed_by)
        : undefined,
    registerCode: ctx.register?.code ?? '',
    cashierName: ctx.staffName(shift.opened_by),
    locale: ctx.locale,
  })
}

async function creditNoteDoc(ctx: PrintContext): Promise<ReceiptDoc | null> {
  const details = await getCreditNoteWithDetails(ctx.db, ctx.job.entity_id)
  if (!details) return null
  const origSale = await getSaleWithDetails(ctx.db, details.creditNote.original_sale_id)
  const saleLineMap = new Map((origSale?.lines ?? []).map((l) => [l.id, l]))
  return buildCreditNoteReceipt({
    creditNote: details.creditNote,
    lines: details.lines.map((l) => {
      const orig = saleLineMap.get(l.sale_line_id)
      return {
        ...l,
        item_name: l.item_name ?? orig?.item_name ?? l.sale_line_id,
        uom_code: l.uom_code ?? orig?.uom_code ?? '',
        line_kind: l.line_kind ?? orig?.line_kind,
        tax_code:
          l.tax_code ?? (orig?.tax_code === 'PPN' || orig?.tax_code === 'PB1' ? orig.tax_code : null),
      }
    }),
    refunds: details.refunds,
    outlet: ctx.outlet,
    receiptSetting: ctx.receiptSetting,
    cashierName: ctx.staffName(details.creditNote.created_by),
    isReprint: ctx.job.kind === 'REPRINT',
    originalSale: origSale?.sale ?? details.creditNote.original_tax,
  })
}

async function prebillDoc(ctx: PrintContext): Promise<ReceiptDoc | null> {
  const { db, outlet } = ctx
  const details = await getLocalBillWithItems(db, ctx.job.entity_id)
  if (!details) return null
  const { bill, items } = details
  const [table, snapshot, taxLookup] = await Promise.all([
    getTableById(db, bill.table_id),
    buildConfigSnapshot(db, {
      outletId: outlet.id,
      businessDate: businessDate(
        bill.last_event_at ?? bill.occurred_at,
        (bill.outlet_timezone || outlet.timezone) as OutletTimezone,
        outlet.day_cutoff_time.slice(0, 5),
      ),
    }),
    loadBillTaxLookup(db),
  ])
  // Never print a total without its tax: the guest would be shown less than the sale charges (EC-025).
  if (!snapshot.ok) throw new PrintDocError(snapshot.reason)
  const { config, cashRoundingUnit } = snapshot
  return buildPrebillDoc({
    billRef: bill.bill_ref,
    tableName: table ? (table.area ? `${table.code} — ${table.area}` : table.code) : bill.table_id,
    occurredAt: bill.prebill_printed_at ?? bill.last_event_at ?? bill.occurred_at,
    staffName: ctx.staffName(bill.created_by),
    customerName: bill.customer_name,
    items,
    bill,
    totals: computeBillTotals({ bill, items, config, cashRoundingUnit, taxLookup }),
    priceTaxMode: config.priceTaxMode,
    taxProfile: config.taxProfile,
    taxRate: config.taxRate,
    serviceChargeRate: config.serviceChargeRate,
    ...(config.ppnRate !== undefined ? { ppnRate: config.ppnRate } : {}),
    ...(config.pb1Rate !== undefined ? { pb1Rate: config.pb1Rate } : {}),
    taxLookup,
    outlet,
    billTimezone: bill.outlet_timezone,
    receiptSetting: ctx.receiptSetting,
    locale: ctx.locale,
  })
}

async function saleDoc(ctx: PrintContext): Promise<ReceiptDoc | null> {
  const details = await getSaleWithDetails(ctx.db, ctx.job.entity_id)
  if (!details) return null
  return buildReceipt({
    kind: ctx.job.kind === 'REPRINT' ? 'REPRINT' : ctx.job.kind === 'PREBILL' ? 'PREBILL' : 'RECEIPT',
    sale: details.sale,
    lines: details.lines,
    payments: details.payments,
    outlet: ctx.outlet,
    receiptSetting: ctx.receiptSetting,
    registerCode: ctx.register?.code,
    cashierName: ctx.staffName(details.sale.created_by),
    locale: ctx.locale,
    columns: ctx.columns,
  })
}

/** Builds the document of a print job; `null` when its source is missing (or the job prints nothing). */
export async function resolveReceiptDocForJob(
  db: SolvaDb,
  job: PrintJobRecord,
  columns: 32 | 48,
): Promise<ReceiptDoc | null> {
  if (job.kind === 'CASH_DRAWER') return null
  const device = await getMeta(db, 'device')
  const locale: LocaleId = job.receipt_locale === 'en-US' ? 'en-US' : 'id-ID'
  if (job.kind === 'TEST') return testPageDoc(db, device, locale, columns)

  if (!device) return null
  const [outlet, receiptSetting, staffList, regs] = await Promise.all([
    getOutlet(db, device.outlet_id),
    getOutletReceiptSetting(db, device.outlet_id),
    listActiveStaff(db),
    listRegisters(db, device.outlet_id),
  ])
  if (!outlet) return null
  const staff = new Map(staffList.map((s) => [s.id, s.display_name]))
  const ctx: PrintContext = {
    db,
    job,
    columns,
    locale,
    outlet,
    receiptSetting,
    register: regs.find((r) => r.id === device.register_id),
    staffName: (staffId) => staff.get(staffId) ?? staffId,
  }

  if (job.kind === 'SHIFT_OPENING') return shiftOpeningDoc(ctx)
  if (job.kind === 'SHIFT_RECAP') return shiftRecapDoc(ctx)
  if (job.kind === 'CREDIT_NOTE' || job.entity_type === 'CREDIT_NOTE') return creditNoteDoc(ctx)
  if (job.kind === 'PREBILL' && job.entity_type === 'BILL') return prebillDoc(ctx)
  return saleDoc(ctx)
}
