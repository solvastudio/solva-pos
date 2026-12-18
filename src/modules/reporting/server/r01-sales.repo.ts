import '@tanstack/react-start/server-only'
import { sql, type SQL } from 'drizzle-orm'
import { summarizeRanges, type OutletDateRange } from '~/lib/contracts/report-range'
import { uuidList, type TenantTx } from '~/server/db'
import { REPORT_MAX_TABLE_ROWS, type CashierSalesBreakdownItem, type ReportGroupBy, type SalesReportResult } from '../shared'
import {
  buildGroupRow,
  foldPayments,
  foldTaxByGroup,
  sumGroupRows,
  toSafeReportMoney,
  type CashierRow,
  type GroupRow,
  type PaymentRow,
  type TaxRow,
} from './r01-sales-fold'
import { reportDateRangeSql } from './report-range-sql'

export { toSafeReportMoney }

function periodExpr(col: SQL, groupBy: ReportGroupBy): SQL {
  if (groupBy === 'WEEK') {
    return sql`to_char(date_trunc('week', ${col}::timestamp)::date, 'YYYY-MM-DD')`
  }
  if (groupBy === 'MONTH') {
    return sql`to_char(date_trunc('month', ${col}::timestamp)::date, 'YYYY-MM')`
  }
  return sql`to_char(${col}, 'YYYY-MM-DD')`
}

export interface SalesReportQueryInput {
  readonly tenantId: string
  readonly outletIds: readonly string[]
  readonly ranges: readonly OutletDateRange[]
  readonly groupBy: ReportGroupBy
  readonly cashierId?: string | null
  readonly registerId?: string | null
}

export async function querySalesReport(
  tx: TenantTx,
  input: SalesReportQueryInput,
): Promise<SalesReportResult> {
  if (input.outletIds.length === 0) {
    return {
      range: summarizeRanges(input.ranges),
      rows: [],
      totals: {
        transactionCount: 0,
        voidCount: 0,
        gross: 0,
        discount: 0,
        netSubtotal: 0,
        serviceCharge: 0,
        tax: 0,
        rounding: 0,
        totalReceived: 0,
        returns: 0,
        netSales: 0,
        netBeforeTax: 0,
        netTax: 0,
        netTaxPb1: 0,
        netTaxPpn: 0,
        netRounding: 0,
        averageTransaction: 0,
      },
      byPaymentMethod: [],
      byCashier: [],
      truncated: false,
    }
  }

  const outletIdSqlList = uuidList(input.outletIds)

  const saleExtraPredicates: SQL[] = []
  const cnExtraPredicates: SQL[] = []
  if (input.cashierId) {
    saleExtraPredicates.push(sql`AND s.created_by = ${input.cashierId}::uuid`)
    cnExtraPredicates.push(sql`AND cn.created_by = ${input.cashierId}::uuid`)
  }
  if (input.registerId) {
    saleExtraPredicates.push(sql`AND s.register_id = ${input.registerId}::uuid`)
    cnExtraPredicates.push(sql`AND cn.register_id = ${input.registerId}::uuid`)
  }
  const saleExtraSql =
    saleExtraPredicates.length > 0 ? sql.join(saleExtraPredicates, sql` `) : sql.raw('')
  const cnExtraSql =
    cnExtraPredicates.length > 0 ? sql.join(cnExtraPredicates, sql` `) : sql.raw('')

  const salePeriodSql = periodExpr(sql`s.business_date`, input.groupBy)
  const cnPeriodSql = periodExpr(sql`cn.business_date`, input.groupBy)

  const groupRes = await tx.execute(sql`
    WITH sale_agg AS (
      SELECT
        ${salePeriodSql} AS period_key,
        s.outlet_id,
        COUNT(*) FILTER (WHERE s.status = 'PAID')::bigint AS tx_count,
        COUNT(*) FILTER (WHERE s.status = 'VOID')::bigint AS void_count,
        COALESCE(SUM(s.gross_total) FILTER (WHERE s.status = 'PAID'), 0)::bigint AS gross,
        COALESCE(SUM(s.line_discount_total + s.bill_discount_total) FILTER (WHERE s.status = 'PAID'), 0)::bigint AS discount,
        COALESCE(SUM(s.net_subtotal) FILTER (WHERE s.status = 'PAID'), 0)::bigint AS net_subtotal,
        COALESCE(SUM(s.service_charge) FILTER (WHERE s.status = 'PAID'), 0)::bigint AS service_charge,
        COALESCE(SUM(s.tax_amount) FILTER (WHERE s.status = 'PAID'), 0)::bigint AS tax,
        COALESCE(SUM(s.rounding) FILTER (WHERE s.status = 'PAID'), 0)::bigint AS rounding,
        COALESCE(SUM(s.total_due) FILTER (WHERE s.status = 'PAID'), 0)::bigint AS total_received
      FROM sale s
      WHERE s.tenant_id = ${input.tenantId}::uuid
        AND ${reportDateRangeSql('s', input.ranges)}
        AND s.outlet_id IN (${outletIdSqlList})
        ${saleExtraSql}
      GROUP BY 1, 2
    ),
    cn_agg AS (
      SELECT
        ${cnPeriodSql} AS period_key,
        cn.outlet_id,
        COALESCE(SUM(cn.net_total), 0)::bigint AS cn_net,
        COALESCE(SUM(cn.service_total), 0)::bigint AS cn_service,
        COALESCE(SUM(cn.tax_total), 0)::bigint AS cn_tax,
        COALESCE(SUM(cn.rounding), 0)::bigint AS cn_rounding,
        COALESCE(SUM(cn.refund_total), 0)::bigint AS cn_refund
      FROM credit_note cn
      WHERE cn.tenant_id = ${input.tenantId}::uuid
        AND cn.status = 'POSTED'
        AND ${reportDateRangeSql('cn', input.ranges)}
        AND cn.outlet_id IN (${outletIdSqlList})
        ${cnExtraSql}
      GROUP BY 1, 2
    ),
    combined_keys AS (
      SELECT period_key, outlet_id FROM sale_agg
      UNION
      SELECT period_key, outlet_id FROM cn_agg
    )
    SELECT
      ck.period_key,
      ck.outlet_id,
      o.code AS outlet_code,
      o.name AS outlet_name,
      COALESCE(sa.tx_count, 0) AS tx_count,
      COALESCE(sa.void_count, 0) AS void_count,
      COALESCE(sa.gross, 0) AS gross,
      COALESCE(sa.discount, 0) AS discount,
      COALESCE(sa.net_subtotal, 0) AS net_subtotal,
      COALESCE(sa.service_charge, 0) AS service_charge,
      COALESCE(sa.tax, 0) AS tax,
      COALESCE(sa.rounding, 0) AS rounding,
      COALESCE(sa.total_received, 0) AS total_received,
      COALESCE(ca.cn_net, 0) AS cn_net,
      COALESCE(ca.cn_service, 0) AS cn_service,
      COALESCE(ca.cn_tax, 0) AS cn_tax,
      COALESCE(ca.cn_rounding, 0) AS cn_rounding,
      COALESCE(ca.cn_refund, 0) AS cn_refund
    FROM combined_keys ck
    JOIN outlet o ON o.tenant_id = ${input.tenantId}::uuid AND o.id = ck.outlet_id
    LEFT JOIN sale_agg sa ON sa.period_key = ck.period_key AND sa.outlet_id = ck.outlet_id
    LEFT JOIN cn_agg ca ON ca.period_key = ck.period_key AND ca.outlet_id = ck.outlet_id
    ORDER BY ck.period_key ASC, o.code ASC
    LIMIT ${REPORT_MAX_TABLE_ROWS + 1}
  `)

  const paymentRes = await tx.execute(sql`
    SELECT
      ${salePeriodSql} AS period_key,
      s.outlet_id,
      sp.method_code,
      MAX(sp.method_name) AS method_name,
      sp.method_kind,
      COALESCE(SUM(sp.amount_applied), 0)::bigint AS amount_applied,
      COUNT(DISTINCT s.id)::bigint AS tx_count
    FROM sale_payment sp
    JOIN sale s ON s.tenant_id = sp.tenant_id AND s.id = sp.sale_id
    WHERE s.tenant_id = ${input.tenantId}::uuid
      AND s.status = 'PAID'
      AND ${reportDateRangeSql('s', input.ranges)}
      AND s.outlet_id IN (${outletIdSqlList})
      ${saleExtraSql}
    GROUP BY 1, 2, 3, 5
    ORDER BY sp.method_kind ASC, sp.method_code ASC
  `)

  const cashierRes = await tx.execute(sql`
    SELECT
      s.created_by AS cashier_id,
      COALESCE(u.display_name, s.created_by::text) AS cashier_name,
      COUNT(*)::bigint AS tx_count,
      COALESCE(SUM(s.total_due), 0)::bigint AS total_received
    FROM sale s
    LEFT JOIN app_user u ON u.id = s.created_by
    WHERE s.tenant_id = ${input.tenantId}::uuid
      AND s.status = 'PAID'
      AND ${reportDateRangeSql('s', input.ranges)}
      AND s.outlet_id IN (${outletIdSqlList})
      ${saleExtraSql}
    GROUP BY s.created_by, u.display_name
    ORDER BY total_received DESC, cashier_name ASC
  `)

  const saleTaxRes = await tx.execute(sql`
    SELECT
      ${salePeriodSql} AS period_key,
      s.outlet_id,
      COALESCE(sl.tax_code, CASE WHEN s.tax_profile IN ('PPN','PB1') THEN s.tax_profile END) AS tax_code,
      COALESCE(SUM(sl.tax_alloc), 0)::bigint AS tax
    FROM sale_line sl
    JOIN sale s ON s.tenant_id = sl.tenant_id AND s.id = sl.sale_id
    WHERE s.tenant_id = ${input.tenantId}::uuid
      AND s.status = 'PAID'
      AND ${reportDateRangeSql('s', input.ranges)}
      AND s.outlet_id IN (${outletIdSqlList})
      ${saleExtraSql}
    GROUP BY 1, 2, 3
  `)

  const cnTaxRes = await tx.execute(sql`
    SELECT
      ${cnPeriodSql} AS period_key,
      cn.outlet_id,
      COALESCE(sl.tax_code, CASE WHEN s.tax_profile IN ('PPN','PB1') THEN s.tax_profile END) AS tax_code,
      COALESCE(SUM(cnl.refund_tax), 0)::bigint AS tax
    FROM credit_note_line cnl
    JOIN credit_note cn ON cn.tenant_id = cnl.tenant_id AND cn.id = cnl.credit_note_id
    JOIN sale_line sl ON sl.tenant_id = cnl.tenant_id AND sl.id = cnl.sale_line_id
    JOIN sale s ON s.tenant_id = sl.tenant_id AND s.id = sl.sale_id
    WHERE cn.tenant_id = ${input.tenantId}::uuid
      AND cn.status = 'POSTED'
      AND ${reportDateRangeSql('cn', input.ranges)}
      AND cn.outlet_id IN (${outletIdSqlList})
      ${cnExtraSql}
    GROUP BY 1, 2, 3
  `)

  const taxByGroup = foldTaxByGroup(saleTaxRes.rows as unknown as TaxRow[], cnTaxRes.rows as unknown as TaxRow[])
  const { paymentsByGroupKey, overall } = foldPayments(paymentRes.rows as unknown as PaymentRow[])

  const rawRows = groupRes.rows as unknown as GroupRow[]
  const truncated = rawRows.length > REPORT_MAX_TABLE_ROWS
  const boundedRows = truncated ? rawRows.slice(0, REPORT_MAX_TABLE_ROWS) : rawRows
  const rows = boundedRows.map((r) => buildGroupRow(r, taxByGroup, paymentsByGroupKey))
  const totals = sumGroupRows(rows)

  const byCashier: CashierSalesBreakdownItem[] = (cashierRes.rows as unknown as CashierRow[]).map((c) => ({
    cashierId: c.cashier_id,
    cashierName: c.cashier_name,
    transactionCount: toSafeReportMoney(c.tx_count),
    totalReceived: toSafeReportMoney(c.total_received),
  }))

  return {
    range: summarizeRanges(input.ranges),
    rows,
    totals,
    byPaymentMethod: overall,
    byCashier,
    truncated,
  }
}
