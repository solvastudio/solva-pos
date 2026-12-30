import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import {
  exportPurchaseSummaryCsv,
  exportReportCsv,
  getDashboard,
  getOpsReport,
  getOptionSalesReport,
  getPurchaseSummary,
  getSalesReport,
  getShiftReport,
  isReportBusyError,
  ReportExportTooLargeError,
} from '~/modules/reporting/public'
import {
  PurchaseSummaryRequestSchema,
  ReportFilterSchema,
  type DashboardReportResult,
  type OpsReportResult,
  type OptionSalesReportResult,
  type PurchaseSummaryResult,
  type ReportActionOutcome,
  type ReportCsvExportResult,
  type SalesReportResult,
  type ShiftReportResult,
} from '~/modules/reporting/shared'
import { requirePermission } from '~/server/auth/auth-middleware'
import { publicErrorMiddleware } from '../middleware'

async function runReportOutcome<T>(fn: () => Promise<T>): Promise<ReportActionOutcome<T>> {
  try {
    const data = await fn()
    return { ok: true, data }
  } catch (err) {
    if (isReportBusyError(err)) {
      return { ok: false, busy: true, errorKey: 'admin.report.busy' }
    }
    if (err instanceof ReportExportTooLargeError) {
      return { ok: false, busy: false, errorKey: 'admin.report.exportTooLarge' }
    }
    throw err
  }
}

export const getDashboardFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => ReportFilterSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('report.view')])
  .handler(async ({ data, context }): Promise<ReportActionOutcome<DashboardReportResult>> => {
    return runReportOutcome(() => getDashboard(context.auth, data))
  })

export const getSalesReportFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => ReportFilterSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('report.view')])
  .handler(async ({ data, context }): Promise<ReportActionOutcome<SalesReportResult>> => {
    return runReportOutcome(() => getSalesReport(context.auth, data))
  })

export const getOptionSalesReportFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => ReportFilterSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('report.view')])
  .handler(async ({ data, context }): Promise<ReportActionOutcome<OptionSalesReportResult>> => {
    return runReportOutcome(() => getOptionSalesReport(context.auth, data))
  })

export const getShiftReportFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => ReportFilterSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('report.view')])
  .handler(async ({ data, context }): Promise<ReportActionOutcome<ShiftReportResult>> => {
    return runReportOutcome(() => getShiftReport(context.auth, data))
  })

export const getOpsReportFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => ReportFilterSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('report.view')])
  .handler(async ({ data, context }): Promise<ReportActionOutcome<OpsReportResult>> => {
    return runReportOutcome(() => getOpsReport(context.auth, data))
  })

const exportReportCsvParamSchema = z.object({
  kind: z.enum(['sales', 'sales-options', 'shifts', 'operations']),
  filter: ReportFilterSchema,
})

export const exportReportCsvFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => exportReportCsvParamSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('report.view')])
  .handler(async ({ data, context }): Promise<ReportActionOutcome<ReportCsvExportResult>> => {
    return runReportOutcome(() => exportReportCsv(context.auth, data.kind, data.filter))
  })

export const getPurchaseSummaryFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => PurchaseSummaryRequestSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.view_cost')])
  .handler(async ({ data, context }): Promise<ReportActionOutcome<PurchaseSummaryResult>> => {
    return runReportOutcome(() => getPurchaseSummary(context.auth, data))
  })

export const exportPurchaseSummaryCsvFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => PurchaseSummaryRequestSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('inventory.view_cost')])
  .handler(async ({ data, context }): Promise<ReportActionOutcome<ReportCsvExportResult>> => {
    return runReportOutcome(() => exportPurchaseSummaryCsv(context.auth, data))
  })
