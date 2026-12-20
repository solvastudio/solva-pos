import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { summarizeRanges } from '~/lib/contracts/report-range'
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

export function parseReportFilterOrThrow(raw: ReportFilterInput): ReportFilter {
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
