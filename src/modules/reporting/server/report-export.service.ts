import '@tanstack/react-start/server-only'
import { rangeBounds, type EffectiveReportRange } from '~/lib/contracts/report-range'
import { toCsv } from '~/lib/format/csv'
import type {
  OpsReportResult,
  ReportCsvExportResult,
  ReportExportKind,
  ReportFilter,
  PurchaseSummaryRequest,
  ReportFilterInput,
} from '../shared'
import {
  getOpsReport,
  getOptionSalesReport,
  getPurchaseSummary,
  getSalesReport,
  getShiftReport,
  parseReportFilterOrThrow,
  type ReportActorContext,
  type ReportDeps,
} from './report.service'

type CsvCell = string | number | null

/** One entry per column, so a header cannot drift away from its value. Key order is column order. */
type CsvColumns<T> = Record<string, (item: T) => CsvCell>

function csvFilename(prefix: string, range: EffectiveReportRange): string {
  const bounds = rangeBounds(range)
  return bounds ? `${prefix}-${bounds.from}-${bounds.to}.csv` : `${prefix}.csv`
}

/** A file cannot carry the on-screen warning, so an export that would miss rows is refused. */
export class ReportExportTooLargeError extends Error {}

function csvResult<T>(
  prefix: string,
  report: { readonly range: EffectiveReportRange; readonly truncated: boolean },
  items: readonly T[],
  columns: CsvColumns<T>,
): ReportCsvExportResult {
  if (report.truncated) throw new ReportExportTooLargeError()
  const getters = Object.values(columns)
  return {
    filename: csvFilename(prefix, report.range),
    csv: toCsv(
      items.map((item) => getters.map((get) => get(item))),
      Object.keys(columns),
      { withBom: true },
    ),
    rowCount: items.length,
  }
}

async function salesCsv(actor: ReportActorContext, filter: ReportFilter, deps?: ReportDeps) {
  const res = await getSalesReport(actor, filter, deps)
  return csvResult('solva-sales', res, res.rows, {
    period: (r) => r.periodKey,
    outlet_code: (r) => r.outletCode,
    outlet_name: (r) => r.outletName,
    transaction_count: (r) => r.transactionCount,
    gross: (r) => r.gross,
    discount: (r) => r.discount,
    net_subtotal: (r) => r.netSubtotal,
    service_charge: (r) => r.serviceCharge,
    tax: (r) => r.tax,
    net_tax: (r) => r.netTax,
    net_tax_pb1: (r) => r.netTaxPb1,
    net_tax_ppn: (r) => r.netTaxPpn,
    rounding: (r) => r.rounding,
    total_received: (r) => r.totalReceived,
    returns: (r) => r.returns,
    net_sales: (r) => r.netSales,
    void_count: (r) => r.voidCount,
  })
}

async function optionSalesCsv(actor: ReportActorContext, filter: ReportFilter, deps?: ReportDeps) {
  const res = await getOptionSalesReport(actor, filter, deps)
  type Row = (typeof res.rows)[number]
  const costColumns: CsvColumns<Row> = res.costVisible
    ? { estimated_cost_total: (r) => r.costTotal, estimated_margin_total: (r) => r.marginTotal }
    : {}
  // A too broad range returns no rows at all, which would save as an empty file.
  const report = { range: res.range, truncated: res.truncated || res.tooBroad }
  return csvResult<Row>('solva-sales-options', report, res.rows, {
    option_name: (r) => r.optionName,
    option_qty: (r) => r.optionQty,
    line_count: (r) => r.lineCount,
    price_delta_total: (r) => r.priceDeltaTotal,
    ...costColumns,
  })
}

async function shiftsCsv(actor: ReportActorContext, filter: ReportFilter, deps?: ReportDeps) {
  const res = await getShiftReport(actor, filter, deps)
  return csvResult('solva-shifts', res, res.rows, {
    business_date: (r) => r.businessDate,
    register: (r) => r.registerLabel,
    cashier: (r) => r.cashierName,
    closed_by: (r) => r.closedByName ?? '',
    opened_at: (r) => r.openedAt,
    closed_at: (r) => r.closedAt ?? '',
    opening_cash: (r) => r.openingCash,
    cash_sales: (r) => r.cashSales,
    cash_in: (r) => r.cashIn,
    cash_out: (r) => r.cashOut,
    cash_refunds: (r) => r.cashRefunds,
    expected_cash: (r) => r.expectedCash,
    counted_cash: (r) => r.countedCash ?? '',
    variance: (r) => r.variance ?? '',
    non_cash_total: (r) => r.nonCashTotal,
    status: (r) => r.status,
  })
}

/** One row of the operations export; every section fills the same ten columns. */
interface OpsCsvRow {
  section: string
  outlet_code: CsvCell
  business_date: CsvCell
  invoice_no: CsvCell
  sku_code?: CsvCell
  item_name?: CsvCell
  qty?: CsvCell
  amount?: CsvCell
  detail?: CsvCell
  customer_phone?: CsvCell
}

const OPS_COLUMNS: CsvColumns<OpsCsvRow> = {
  section: (r) => r.section,
  outlet_code: (r) => r.outlet_code,
  business_date: (r) => r.business_date,
  invoice_no: (r) => r.invoice_no,
  sku_code: (r) => r.sku_code ?? '',
  item_name: (r) => r.item_name ?? '',
  qty: (r) => r.qty ?? '',
  amount: (r) => r.amount ?? '',
  detail: (r) => r.detail ?? '',
  customer_phone: (r) => r.customer_phone ?? '',
}

/** The item columns shared by the sections that report one sale line. */
function saleLineColumns(r: {
  outletCode: CsvCell
  businessDate: CsvCell
  invoiceNo: CsvCell
  skuCode: CsvCell
  itemName: CsvCell
  qty: CsvCell
  customerPhone: CsvCell
}) {
  return {
    outlet_code: r.outletCode,
    business_date: r.businessDate,
    invoice_no: r.invoiceNo,
    sku_code: r.skuCode,
    item_name: r.itemName,
    qty: r.qty,
    customer_phone: r.customerPhone,
  }
}

function opsDocumentRows(sections: OpsReportResult['sections']): OpsCsvRow[] {
  return [
    ...sections.staleHarga.map((r) => ({
      ...saleLineColumns(r),
      section: 'HARGA_STALE',
      amount: r.diffAmount,
      detail: `unit=${r.unitPrice}`,
    })),
    ...sections.itemNonaktifTarifBeda.map((r) => ({
      ...saleLineColumns(r),
      section: r.flagCode,
      amount: r.diffAmount,
    })),
    ...sections.selisihHitung.map((r) => ({
      section: 'SELISIH_HITUNG',
      outlet_code: r.outletCode,
      business_date: r.businessDate,
      invoice_no: r.invoiceNo,
      amount: r.diffAmount,
      detail: `client=${r.clientTotal ?? ''} server=${r.serverTotal ?? ''}`,
      customer_phone: r.customerPhone,
    })),
    ...sections.nomorKonflik.map((r) => ({
      section: 'NOMOR_KONFLIK',
      outlet_code: r.outletCode,
      business_date: r.businessDate,
      invoice_no: r.documentNo,
      detail: r.originalNo ?? '',
      customer_phone: r.customerPhone,
    })),
    ...sections.voidDenganRetur.map((r) => ({
      section: 'VOID_DENGAN_RETUR',
      outlet_code: r.outletCode,
      business_date: r.businessDate,
      invoice_no: r.invoiceNo,
      amount: r.totalDue,
      customer_phone: r.customerPhone,
    })),
    ...sections.gapInvoice.map((r) => ({
      section: 'GAP_INVOICE',
      outlet_code: r.outletCode,
      business_date: r.detectedAt.slice(0, 10),
      invoice_no: `${r.docType} ${r.period} #${r.seqFrom}-${r.seqTo}`,
      detail: r.reasonText ?? r.status,
    })),
    ...sections.attention.map((r) => ({
      section: 'ATTENTION',
      outlet_code: r.outletCode,
      business_date: r.createdAt.slice(0, 10),
      invoice_no: r.invoiceNo ?? r.commandId,
      amount: r.totalDue,
      detail: `${r.reasonClass}:${r.reasonCode}`,
    })),
  ]
}

function opsLineRows(sections: OpsReportResult['sections']): OpsCsvRow[] {
  return [
    ...sections.itemTidakTersedia.map((r) => ({
      ...saleLineColumns(r),
      section: 'ITEM_TIDAK_TERSEDIA',
      amount: r.lineGross,
      detail: `unit=${r.unitPrice}`,
    })),
    ...sections.tanpaResep.map((r) => ({
      ...saleLineColumns(r),
      section: 'TANPA_RESEP',
      amount: r.lineGross,
      detail: `unit=${r.unitPrice}`,
    })),
    ...sections.openPrice.map((r) => ({
      ...saleLineColumns(r),
      section: 'OPEN_PRICE',
      amount: r.lineGross,
      detail: `cashier=${r.cashierName}`,
    })),
  ]
}

/** Bill sections reuse the invoice, SKU and item columns for the bill, table and device. */
function opsBillRows(sections: OpsReportResult['sections']): OpsCsvRow[] {
  return [
    ...sections.orphanBills.map((r) => ({
      section: 'ORPHAN_BILL',
      outlet_code: r.outletCode,
      business_date: r.lastEventAt.slice(0, 10),
      invoice_no: r.billRef,
      sku_code: r.tableCode,
      item_name: r.leaseDeviceName,
      qty: String(r.itemCount),
      amount: r.estimatedTotal,
      detail: r.deviceRevokedAt ? `revoked=${r.deviceRevokedAt.slice(0, 10)}` : `ageHours=${r.ageHours}`,
    })),
    ...sections.duplicateBills.map((r) => ({
      section: 'BILL_GANDA_MEJA',
      outlet_code: r.outletCode,
      business_date: r.businessDate,
      invoice_no: r.billRef ?? r.billId,
      sku_code: r.tableCode ?? '',
      item_name: r.leaseDeviceName ?? '',
      qty: String(r.openCount),
      detail: r.billStatus ?? '',
    })),
    ...sections.fnbOnRetail.map((r) => ({
      section: 'TIPE_USAHA_BERUBAH',
      outlet_code: r.outletCode,
      business_date: r.businessDate,
      invoice_no: r.billRef ?? r.billId,
      sku_code: r.tableCode ?? '',
      item_name: r.leaseDeviceName ?? '',
      detail: r.billStatus ?? '',
    })),
    ...sections.inactiveShifts.map((r) => ({
      section: 'SHIFT_NONAKTIF',
      outlet_code: r.outletCode,
      business_date: r.businessDate,
      invoice_no: r.registerCode ?? r.shiftId,
      item_name: r.cashierName,
      amount: r.openingCash,
      detail: [r.outletInactive ? 'outlet' : '', r.registerInactive ? 'register' : '']
        .filter(Boolean)
        .join('+'),
    })),
  ]
}

async function operationsCsv(actor: ReportActorContext, filter: ReportFilter, deps?: ReportDeps) {
  const res = await getOpsReport(actor, filter, deps)
  const rows = [
    ...opsDocumentRows(res.sections),
    ...opsLineRows(res.sections),
    ...opsBillRows(res.sections),
  ]
  const report = { range: res.range, truncated: res.truncatedSections.length > 0 }
  return csvResult('solva-operations', report, rows, OPS_COLUMNS)
}

const EXPORTERS: Record<
  ReportExportKind,
  (actor: ReportActorContext, filter: ReportFilter, deps?: ReportDeps) => Promise<ReportCsvExportResult>
> = {
  sales: salesCsv,
  'sales-options': optionSalesCsv,
  shifts: shiftsCsv,
  operations: operationsCsv,
}

export async function exportReportCsv(
  actor: ReportActorContext,
  kind: ReportExportKind,
  filterInput: ReportFilterInput,
  deps?: ReportDeps,
): Promise<ReportCsvExportResult> {
  return EXPORTERS[kind](actor, parseReportFilterOrThrow(filterInput), deps)
}

export async function exportPurchaseSummaryCsv(
  actor: ReportActorContext,
  request: PurchaseSummaryRequest,
  deps?: ReportDeps,
): Promise<ReportCsvExportResult> {
  const summary = await getPurchaseSummary(actor, request, deps)
  type Row = (typeof summary.rows)[number]
  const amounts: CsvColumns<Row> = {
    gross: (r) => r.gross,
    discount: (r) => r.discount,
    charges: (r) => r.charges,
    adjustments: (r) => r.adjustments,
    ppn: (r) => r.ppn,
    returns: (r) => r.returns,
    net: (r) => r.net,
  }
  return csvResult<Row>(
    `solva-purchases-${request.by.toLowerCase()}`,
    summary,
    summary.rows,
    request.by === 'SUPPLIER'
      ? { supplier: (r) => r.name, ...amounts }
      : { product: (r) => r.name, sku_code: (r) => r.code ?? '', ...amounts },
  )
}
