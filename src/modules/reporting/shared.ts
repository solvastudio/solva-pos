export {
  maskCustomerPhone,
  PURCHASE_SUMMARY_GROUP_BY,
  PurchaseSummaryRequestSchema,
  REPORT_GROUP_BY,
  REPORT_MAX_RANGE_DAYS,
  REPORT_MAX_TABLE_ROWS,
  ReportFilterSchema,
  type CashierSalesBreakdownItem,
  type DashboardAttentionCounts,
  type DashboardDailyPoint,
  type DashboardReportResult,
  type OpsAttentionRow,
  type OpsDuplicateBillRow,
  type OpsFlagLineRow,
  type OpsFnbOnRetailRow,
  type OpsGapInvoiceRow,
  type OpsInactiveShiftRow,
  type OpsItemUnavailableRow,
  type OpsNomorKonflikRow,
  type OpsVoidDenganReturRow,
  type OpsOpenPriceRow,
  type OpsOrphanBillRow,
  type OpsReportResult,
  type OpsReportSections,
  type OpsSelisihHitungRow,
  type OpsStaleHargaRow,
  type OptionSalesReportResult,
  type OptionSalesRow,
  type OptionSalesTotals,
  type PaymentMethodBreakdownItem,
  type PurchaseSummaryGroupBy,
  type PurchaseSummaryRequest,
  type PurchaseSummaryResult,
  type PurchaseSummaryRow,
  type PurchaseSummaryTotals,
  type ReportFilter,
  type ReportFilterInput,
  type ReportGroupBy,
  type SalesReportGroupRow,
  type SalesReportResult,
  type SalesReportTotals,
  type ShiftNonCashMethodItem,
  type ShiftReportResult,
  type ShiftReportRow,
  type ShiftReportRowStatus,
} from '~/lib/contracts/reports'

export {
  DEFAULT_REPORT_RANGE_DAYS,
  type EffectiveReportRange,
  type OutletDateRange,
} from '~/lib/contracts/report-range'

export type ReportExportKind = 'sales' | 'sales-options' | 'shifts' | 'operations'

export interface ReportCsvExportResult {
  readonly filename: string
  readonly csv: string
  readonly rowCount: number
}

export type ReportActionOutcome<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly busy: true; readonly errorKey: 'admin.report.busy' }
  | { readonly ok: false; readonly busy: false; readonly errorKey: 'admin.report.exportTooLarge' }
