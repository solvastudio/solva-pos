import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { rangeBounds, summarizeRanges, type EffectiveReportRange } from '~/lib/contracts/report-range'
import { toCsv } from '~/lib/format/csv'
import { addMoney, toMoney, ZERO } from '~/lib/kernel'
import { estimateOptionCostsForPairs } from '~/modules/catalog/public'
import { withTenantReadOnly, type TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { nowIsoFrom } from '~/server/service-deps'
import {
  PurchaseSummaryRequestSchema,
  ReportFilterSchema,
  type DashboardDailyPoint,
  type DashboardReportResult,
  type OpsReportResult,
  type OptionSalesReportResult,
  type PurchaseSummaryRequest,
  type PurchaseSummaryResult,
  type ReportCsvExportResult,
  type ReportExportKind,
  type ReportFilter,
  type ReportFilterInput,
  type SalesReportResult,
  type ShiftReportResult,
} from '../shared'
import { querySalesReport } from './r01-sales.repo'
import { queryShiftReport } from './r03-shifts.repo'
import { queryDashboardAttentionCounts, queryOpsReport } from './r04-ops.repo'
import { queryPurchaseSummary } from './r05-purchases.repo'
import { foldOptionSales } from './r06-options-fold'
import { queryOptionGroups } from './r06-options.repo'
import { resolveOutletRanges } from './report-range.service'
import { withReportSlot } from './report-slot'

export interface ReportActorContext {
  readonly tenantId: string
  readonly appUserId: string
  readonly outletIds?: readonly string[] | null
  readonly permissions: ReadonlySet<string> | readonly string[]
}

/** Test seam: supply `nowIso` to fix the current instant used for default date ranges. */
export interface ReportDeps {
  readonly nowIso?: () => string
}

export function hasReportPermission(actor: ReportActorContext, code: string): boolean {
  return actor.permissions instanceof Set
    ? actor.permissions.has(code)
    : (actor.permissions as readonly string[]).includes(code)
}

function parseReportFilterOrThrow(raw: ReportFilterInput): ReportFilter {
  const parsed = ReportFilterSchema.safeParse(raw)
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => i.message).join('; ')
    throw new AppError('VALIDATION_FAILED', msg || 'Invalid report filter')
  }
  return parsed.data
}

async function resolveScopedOutletIds(
  tx: TenantTx,
  actor: ReportActorContext,
  requestedOutletIds: readonly string[],
): Promise<string[]> {
  if (!hasReportPermission(actor, 'report.view')) {
    throw new AppError('FORBIDDEN', 'Missing permission report.view')
  }

  // Only `null` grants every outlet; a missing scope (undefined) fails closed to no outlets.
  const allowedScope = actor.outletIds === undefined ? [] : actor.outletIds
  if (allowedScope !== null) {
    const allowedSet = new Set(allowedScope.map((id) => id.toLowerCase()))
    if (requestedOutletIds.length > 0) {
      for (const reqId of requestedOutletIds) {
        if (!allowedSet.has(reqId.toLowerCase())) {
          throw new AppError('FORBIDDEN', `Outlet ${reqId} is outside actor outlet scope`)
        }
      }
      return [...requestedOutletIds]
    }
    return [...allowedScope]
  }

  if (requestedOutletIds.length > 0) {
    return [...requestedOutletIds]
  }

  const res = await tx.execute(
    sql`SELECT id FROM outlet WHERE tenant_id = ${actor.tenantId}::uuid ORDER BY code ASC`,
  )
  return (res.rows as Array<{ id: string }>).map((r) => r.id)
}

export async function getSalesReport(
  actor: ReportActorContext,
  filterInput: ReportFilterInput,
  deps?: ReportDeps,
): Promise<SalesReportResult> {
  const filter = parseReportFilterOrThrow(filterInput)
  return withReportSlot(actor.tenantId, () =>
    withTenantReadOnly(actor.tenantId, async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL statement_timeout = '15s'`))
      const outletIds = await resolveScopedOutletIds(tx, actor, filter.outletIds)
      return querySalesReport(tx, {
        tenantId: actor.tenantId,
        outletIds,
        ranges: await resolveOutletRanges(tx, actor.tenantId, outletIds, filter, nowIsoFrom(deps)),
        groupBy: filter.groupBy,
        cashierId: filter.cashierId ?? null,
        registerId: filter.registerId ?? null,
      })
    }),
  )
}

export async function getOptionSalesReport(
  actor: ReportActorContext,
  filterInput: ReportFilterInput,
  deps?: ReportDeps,
): Promise<OptionSalesReportResult> {
  const filter = parseReportFilterOrThrow(filterInput)
  const costVisible = hasReportPermission(actor, 'inventory.view_cost')
  return withReportSlot(actor.tenantId, () =>
    withTenantReadOnly(actor.tenantId, async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL statement_timeout = '15s'`))
      const outletIds = await resolveScopedOutletIds(tx, actor, filter.outletIds)
      const ranges = await resolveOutletRanges(tx, actor.tenantId, outletIds, filter, nowIsoFrom(deps))
      const range = summarizeRanges(ranges)
      const { groups, tooBroad } = await queryOptionGroups(tx, {
        tenantId: actor.tenantId,
        outletIds,
        ranges,
      })
      if (tooBroad) {
        return {
          range,
          rows: [],
          totals: { priceDeltaTotal: 0, costTotal: null, marginTotal: null },
          costVisible,
          truncated: false,
          tooBroad: true,
        }
      }
      const costs = costVisible
        ? await estimateOptionCostsForPairs(
            tx,
            actor.tenantId,
            groups.flatMap((g) =>
              g.modifierId !== null && g.skuId !== null
                ? [{ modifierId: g.modifierId, menuSkuId: g.skuId }]
                : [],
            ),
          )
        : null
      const folded = foldOptionSales(groups, costs)
      return { range, ...folded, costVisible, tooBroad: false }
    }),
  )
}

export async function getShiftReport(
  actor: ReportActorContext,
  filterInput: ReportFilterInput,
  deps?: ReportDeps,
): Promise<ShiftReportResult> {
  const filter = parseReportFilterOrThrow(filterInput)
  return withReportSlot(actor.tenantId, () =>
    withTenantReadOnly(actor.tenantId, async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL statement_timeout = '15s'`))
      const outletIds = await resolveScopedOutletIds(tx, actor, filter.outletIds)
      return queryShiftReport(tx, {
        tenantId: actor.tenantId,
        outletIds,
        ranges: await resolveOutletRanges(tx, actor.tenantId, outletIds, filter, nowIsoFrom(deps)),
        cashierId: filter.cashierId ?? null,
        registerId: filter.registerId ?? null,
      })
    }),
  )
}

export async function getOpsReport(
  actor: ReportActorContext,
  filterInput: ReportFilterInput,
  deps?: ReportDeps,
): Promise<OpsReportResult> {
  const filter = parseReportFilterOrThrow(filterInput)
  return withReportSlot(actor.tenantId, () =>
    withTenantReadOnly(actor.tenantId, async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL statement_timeout = '15s'`))
      const outletIds = await resolveScopedOutletIds(tx, actor, filter.outletIds)
      return queryOpsReport(tx, {
        tenantId: actor.tenantId,
        outletIds,
        ranges: await resolveOutletRanges(tx, actor.tenantId, outletIds, filter, nowIsoFrom(deps)),
        canViewCustomerPhone: hasReportPermission(actor, 'customer.view_phone'),
      })
    }),
  )
}

export async function getDashboard(
  actor: ReportActorContext,
  filterInput: ReportFilterInput,
  deps?: ReportDeps,
): Promise<DashboardReportResult> {
  const filter = parseReportFilterOrThrow({ ...filterInput, groupBy: 'DAY' })
  return withReportSlot(actor.tenantId, () =>
    withTenantReadOnly(actor.tenantId, async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL statement_timeout = '15s'`))
      const outletIds = await resolveScopedOutletIds(tx, actor, filter.outletIds)
      const ranges = await resolveOutletRanges(tx, actor.tenantId, outletIds, filter, nowIsoFrom(deps))

      const sales = await querySalesReport(tx, {
        tenantId: actor.tenantId,
        outletIds,
        ranges,
        groupBy: 'DAY',
        cashierId: filter.cashierId ?? null,
        registerId: filter.registerId ?? null,
      })
      const shifts = await queryShiftReport(tx, {
        tenantId: actor.tenantId,
        outletIds,
        ranges,
        cashierId: filter.cashierId ?? null,
        registerId: filter.registerId ?? null,
      })
      const attentionCounts = await queryDashboardAttentionCounts(tx, {
        tenantId: actor.tenantId,
        outletIds,
        ranges,
      })

      const dailyMap = new Map<
        string,
        {
          businessDate: string
          netSales: number
          totalReceived: number
          returns: number
          transactionCount: number
        }
      >()
      for (const r of sales.rows) {
        const cur = dailyMap.get(r.periodKey)
        if (cur) {
          cur.netSales = addMoney(toMoney(cur.netSales), toMoney(r.netSales))
          cur.totalReceived = addMoney(toMoney(cur.totalReceived), toMoney(r.totalReceived))
          cur.returns = addMoney(toMoney(cur.returns), toMoney(r.returns))
          cur.transactionCount += r.transactionCount
        } else {
          dailyMap.set(r.periodKey, {
            businessDate: r.periodKey,
            netSales: addMoney(ZERO, toMoney(r.netSales)),
            totalReceived: addMoney(ZERO, toMoney(r.totalReceived)),
            returns: addMoney(ZERO, toMoney(r.returns)),
            transactionCount: r.transactionCount,
          })
        }
      }
      const dailySeries: DashboardDailyPoint[] = [...dailyMap.values()].sort((a, b) =>
        a.businessDate.localeCompare(b.businessDate),
      )

      return {
        range: sales.range,
        kpis: {
          netSales: sales.totals.netSales,
          totalReceived: sales.totals.totalReceived,
          transactionCount: sales.totals.transactionCount,
          voidCount: sales.totals.voidCount,
          averageTransaction: sales.totals.averageTransaction,
          returns: sales.totals.returns,
        },
        dailySeries,
        byPaymentMethod: sales.byPaymentMethod,
        recentShifts: shifts.rows.slice(0, 10),
        attentionCounts,
      }
    }),
  )
}

function csvFilename(prefix: string, range: EffectiveReportRange): string {
  const bounds = rangeBounds(range)
  return bounds ? `${prefix}-${bounds.from}-${bounds.to}.csv` : `${prefix}.csv`
}

/** One entry per column, so a header cannot drift away from its value. Key order is column order. */
function columnsCsv<T>(items: readonly T[], columns: Record<string, (item: T) => string | number | null>): string {
  const getters = Object.values(columns)
  return toCsv(
    items.map((item) => getters.map((get) => get(item))),
    Object.keys(columns),
    { withBom: true },
  )
}

/** Every section of the operations export shares these ten columns. */
type OpsCsvRow = [
  section: string | number | null,
  outletCode: string | number | null,
  businessDate: string | number | null,
  invoiceNo: string | number | null,
  skuCode: string | number | null,
  itemName: string | number | null,
  qty: string | number | null,
  amount: string | number | null,
  detail: string | number | null,
  customerPhone: string | number | null,
]

export async function exportReportCsv(
  actor: ReportActorContext,
  kind: ReportExportKind,
  filterInput: ReportFilterInput,
  deps?: ReportDeps,
): Promise<ReportCsvExportResult> {
  const filter = parseReportFilterOrThrow(filterInput)

  if (kind === 'sales') {
    const res = await getSalesReport(actor, filter, deps)
    return {
      filename: csvFilename(`solva-${kind}`, res.range),
      csv: columnsCsv(res.rows, {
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
      }),
      rowCount: res.rows.length,
    }
  }

  if (kind === 'sales-options') {
    const res = await getOptionSalesReport(actor, filter, deps)
    return {
      filename: csvFilename('solva-sales-options', res.range),
      csv: columnsCsv(res.rows, {
        option_name: (r) => r.optionName,
        option_qty: (r) => r.optionQty,
        line_count: (r) => r.lineCount,
        price_delta_total: (r) => r.priceDeltaTotal,
        ...(res.costVisible
          ? {
              estimated_cost_total: (r: (typeof res.rows)[number]) => r.costTotal,
              estimated_margin_total: (r: (typeof res.rows)[number]) => r.marginTotal,
            }
          : {}),
      }),
      rowCount: res.rows.length,
    }
  }

  if (kind === 'shifts') {
    const res = await getShiftReport(actor, filter, deps)
    return {
      filename: csvFilename(`solva-${kind}`, res.range),
      csv: columnsCsv(res.rows, {
        business_date: (r) => r.businessDate,
        register: (r) => r.registerLabel,
        cashier: (r) => r.cashierName,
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
      }),
      rowCount: res.rows.length,
    }
  }

  const res = await getOpsReport(actor, filter, deps)
  const headers = [
    'section',
    'outlet_code',
    'business_date',
    'invoice_no',
    'sku_code',
    'item_name',
    'qty',
    'amount',
    'detail',
    'customer_phone',
  ]
  const rows: OpsCsvRow[] = []
  for (const r of res.sections.staleHarga) {
    rows.push([
      'HARGA_STALE',
      r.outletCode,
      r.businessDate,
      r.invoiceNo,
      r.skuCode,
      r.itemName,
      r.qty,
      r.diffAmount,
      `unit=${r.unitPrice}`,
      r.customerPhone,
    ])
  }
  for (const r of res.sections.itemNonaktifTarifBeda) {
    rows.push([
      r.flagCode,
      r.outletCode,
      r.businessDate,
      r.invoiceNo,
      r.skuCode,
      r.itemName,
      r.qty,
      r.diffAmount,
      '',
      r.customerPhone,
    ])
  }
  for (const r of res.sections.selisihHitung) {
    rows.push([
      'SELISIH_HITUNG',
      r.outletCode,
      r.businessDate,
      r.invoiceNo,
      '',
      '',
      '',
      r.diffAmount,
      `client=${r.clientTotal ?? ''} server=${r.serverTotal ?? ''}`,
      r.customerPhone,
    ])
  }
  for (const r of res.sections.nomorKonflik) {
    rows.push([
      'NOMOR_KONFLIK',
      r.outletCode,
      r.businessDate,
      r.documentNo,
      '',
      '',
      '',
      null,
      r.originalNo ?? '',
      r.customerPhone,
    ])
  }
  for (const r of res.sections.voidDenganRetur) {
    rows.push([
      'VOID_DENGAN_RETUR',
      r.outletCode,
      r.businessDate,
      r.invoiceNo,
      '',
      '',
      '',
      r.totalDue,
      '',
      r.customerPhone,
    ])
  }
  for (const r of res.sections.gapInvoice) {
    rows.push([
      'GAP_INVOICE',
      r.outletCode,
      r.detectedAt.slice(0, 10),
      `${r.docType} ${r.period} #${r.seqFrom}-${r.seqTo}`,
      '',
      '',
      '',
      null,
      r.reasonText ?? r.status,
      null,
    ])
  }
  for (const r of res.sections.attention) {
    rows.push([
      'ATTENTION',
      r.outletCode,
      r.createdAt.slice(0, 10),
      r.invoiceNo ?? r.commandId,
      '',
      '',
      '',
      r.totalDue,
      `${r.reasonClass}:${r.reasonCode}`,
      null,
    ])
  }
  for (const r of res.sections.itemTidakTersedia) {
    rows.push([
      'ITEM_TIDAK_TERSEDIA',
      r.outletCode,
      r.businessDate,
      r.invoiceNo,
      r.skuCode,
      r.itemName,
      r.qty,
      r.lineGross,
      `unit=${r.unitPrice}`,
      r.customerPhone,
    ])
  }
  for (const r of res.sections.tanpaResep) {
    rows.push([
      'TANPA_RESEP',
      r.outletCode,
      r.businessDate,
      r.invoiceNo,
      r.skuCode,
      r.itemName,
      r.qty,
      r.lineGross,
      `unit=${r.unitPrice}`,
      r.customerPhone,
    ])
  }
  for (const r of res.sections.openPrice) {
    rows.push([
      'OPEN_PRICE',
      r.outletCode,
      r.businessDate,
      r.invoiceNo,
      r.skuCode,
      r.itemName,
      r.qty,
      r.lineGross,
      `cashier=${r.cashierName}`,
      r.customerPhone,
    ])
  }
  for (const r of res.sections.orphanBills) {
    rows.push([
      'ORPHAN_BILL',
      r.outletCode,
      r.lastEventAt.slice(0, 10),
      r.billRef,
      r.tableCode,
      r.leaseDeviceName,
      String(r.itemCount),
      r.estimatedTotal,
      r.deviceRevokedAt ? `revoked=${r.deviceRevokedAt.slice(0, 10)}` : `ageHours=${r.ageHours}`,
      null,
    ])
  }
  for (const r of res.sections.duplicateBills) {
    rows.push([
      'BILL_GANDA_MEJA',
      r.outletCode,
      r.businessDate,
      r.billRef ?? r.billId,
      r.tableCode ?? '',
      r.leaseDeviceName ?? '',
      String(r.openCount),
      null,
      r.billStatus ?? '',
      null,
    ])
  }
  for (const r of res.sections.fnbOnRetail) {
    rows.push([
      'TIPE_USAHA_BERUBAH',
      r.outletCode,
      r.businessDate,
      r.billRef ?? r.billId,
      r.tableCode ?? '',
      r.leaseDeviceName ?? '',
      '',
      null,
      r.billStatus ?? '',
      null,
    ])
  }

  return {
    filename: csvFilename(`solva-${kind}`, res.range),
    csv: toCsv(rows, headers, { withBom: true }),
    rowCount: rows.length,
  }
}

export const exportCsv = exportReportCsv

function assertCanViewCost(actor: ReportActorContext): void {
  if (!hasReportPermission(actor, 'inventory.view_cost')) {
    throw new AppError('FORBIDDEN', 'Missing permission inventory.view_cost')
  }
}

export async function getPurchaseSummary(
  actor: ReportActorContext,
  request: PurchaseSummaryRequest,
  deps?: ReportDeps,
): Promise<PurchaseSummaryResult> {
  const parsed = PurchaseSummaryRequestSchema.safeParse(request)
  if (!parsed.success) {
    throw new AppError(
      'VALIDATION_FAILED',
      parsed.error.issues.map((i) => i.message).join('; ') || 'Invalid report filter',
    )
  }
  assertCanViewCost(actor)
  const { filter, by } = parsed.data
  return withReportSlot(actor.tenantId, () =>
    withTenantReadOnly(actor.tenantId, async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL statement_timeout = '15s'`))
      const outletIds = await resolveScopedOutletIds(tx, actor, filter.outletIds)
      return queryPurchaseSummary(tx, {
        tenantId: actor.tenantId,
        outletIds,
        ranges: await resolveOutletRanges(tx, actor.tenantId, outletIds, filter, nowIsoFrom(deps)),
        by,
      })
    }),
  )
}

export async function exportPurchaseSummaryCsv(
  actor: ReportActorContext,
  request: PurchaseSummaryRequest,
  deps?: ReportDeps,
): Promise<ReportCsvExportResult> {
  const summary = await getPurchaseSummary(actor, request, deps)
  const { by } = request
  const filename = csvFilename(`solva-purchases-${by.toLowerCase()}`, summary.range)
  type Row = (typeof summary.rows)[number]
  const amounts: Record<string, (r: Row) => number> = {
    gross: (r) => r.gross,
    discount: (r) => r.discount,
    charges: (r) => r.charges,
    adjustments: (r) => r.adjustments,
    ppn: (r) => r.ppn,
    returns: (r) => r.returns,
    net: (r) => r.net,
  }
  const csv = columnsCsv<Row>(
    summary.rows,
    by === 'SUPPLIER'
      ? { supplier: (r) => r.name, ...amounts }
      : { product: (r) => r.name, sku_code: (r) => r.code ?? '', ...amounts },
  )

  return { filename, csv, rowCount: summary.rows.length }
}
