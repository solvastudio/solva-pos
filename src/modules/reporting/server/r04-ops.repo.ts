import '@tanstack/react-start/server-only'
import { sql, type SQL } from 'drizzle-orm'
import { summarizeRanges, type OutletDateRange } from '~/lib/contracts/report-range'
import { REPORT_MAX_TABLE_ROWS } from '~/lib/contracts/reports'
import { uuidList, type TenantTx } from '~/server/db'
import {
  maskCustomerPhone,
  type DashboardAttentionCounts,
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
} from '../shared'
import { toSafeReportMoney } from './r01-sales.repo'
import { reportDateRangeSql } from './report-range-sql'

export interface OpsReportQueryInput {
  readonly tenantId: string
  readonly outletIds: readonly string[]
  readonly ranges: readonly OutletDateRange[]
  readonly canViewCustomerPhone: boolean
}

/** One row past the cap, so a cut section can be told apart from one that is exactly full. */
const SECTION_FETCH_LIMIT = REPORT_MAX_TABLE_ROWS + 1

function capSections(sections: OpsReportSections) {
  const truncatedSections: (keyof OpsReportSections)[] = []
  const capped = Object.fromEntries(
    Object.entries(sections).map(([name, rows]: [string, readonly unknown[]]) => {
      if (rows.length <= REPORT_MAX_TABLE_ROWS) return [name, rows]
      truncatedSections.push(name as keyof OpsReportSections)
      return [name, rows.slice(0, REPORT_MAX_TABLE_ROWS)]
    }),
  ) as unknown as OpsReportSections
  return { sections: capped, truncatedSections }
}

function readOptionalMoneyFromJson(
  detail: unknown,
  keys: readonly string[],
): number | null {
  if (!detail || typeof detail !== 'object') return null
  const rec = detail as Record<string, unknown>
  for (const k of keys) {
    const v = rec[k]
    if (typeof v === 'number' && Number.isFinite(v)) {
      return toSafeReportMoney(Math.trunc(v))
    }
    if (typeof v === 'string' && /^-?\d+$/.test(v)) {
      return toSafeReportMoney(v)
    }
  }
  return null
}

function readOptionalStringFromJson(
  detail: unknown,
  keys: readonly string[],
): string | null {
  if (!detail || typeof detail !== 'object') return null
  const rec = detail as Record<string, unknown>
  for (const k of keys) {
    const v = rec[k]
    if (typeof v === 'string' && v.trim().length > 0) {
      return v.trim()
    }
  }
  return null
}

function extractAttentionSummaryFields(
  commandType: string,
  payload: unknown,
): { invoiceNo: string | null; totalDue: number | null } {
  if (!payload || typeof payload !== 'object') {
    return { invoiceNo: null, totalDue: null }
  }
  const p = payload as Record<string, unknown>
  if (commandType === 'FinalizeSale' && p.sale && typeof p.sale === 'object') {
    const s = p.sale as Record<string, unknown>
    const invoiceNo = typeof s.invoice_no === 'string' ? s.invoice_no : null
    const rawTotal = s.total_due ?? s.grand_total
    const totalDue =
      typeof rawTotal === 'number' || typeof rawTotal === 'string'
        ? toSafeReportMoney(rawTotal)
        : null
    return { invoiceNo, totalDue }
  }
  if (commandType === 'FinalizeCreditNote' && p.credit_note && typeof p.credit_note === 'object') {
    const cn = p.credit_note as Record<string, unknown>
    const invoiceNo =
      typeof cn.cn_no === 'string'
        ? cn.cn_no
        : typeof cn.original_invoice_no === 'string'
          ? cn.original_invoice_no
          : null
    const rawTotal = cn.refund_total ?? cn.refund_gross
    const totalDue =
      typeof rawTotal === 'number' || typeof rawTotal === 'string'
        ? toSafeReportMoney(rawTotal)
        : null
    return { invoiceNo, totalDue }
  }
  return { invoiceNo: null, totalDue: null }
}

export async function queryOpsReport(
  tx: TenantTx,
  input: OpsReportQueryInput,
): Promise<OpsReportResult> {
  if (input.outletIds.length === 0) {
    return {
      range: summarizeRanges(input.ranges),
      sections: {
        staleHarga: [],
        itemNonaktifTarifBeda: [],
        selisihHitung: [],
        nomorKonflik: [],
        voidDenganRetur: [],
        gapInvoice: [],
        attention: [],
        itemTidakTersedia: [],
        tanpaResep: [],
        openPrice: [],
        orphanBills: [],
        duplicateBills: [],
        fnbOnRetail: [],
        inactiveShifts: [],
      },
      truncatedSections: [],
    }
  }

  const outletIdSqlList = uuidList(input.outletIds)

  const staleHarga = await queryStaleHarga(tx, input, outletIdSqlList)
  const itemNonaktifTarifBeda = await queryItemNonaktifTarifBeda(tx, input, outletIdSqlList)
  const selisihHitung = await querySelisihHitung(tx, input, outletIdSqlList)
  const nomorKonflik = await queryNomorKonflik(tx, input, outletIdSqlList)
  const voidDenganRetur = await queryVoidDenganRetur(tx, input, outletIdSqlList)
  const gapInvoice = await queryGapInvoice(tx, input, outletIdSqlList)
  const attention = await queryAttention(tx, input, outletIdSqlList)
  const itemTidakTersedia = await querySaleLineFlag(
    tx,
    input,
    outletIdSqlList,
    'ITEM_TIDAK_TERSEDIA',
  )
  const tanpaResep = await querySaleLineFlag(tx, input, outletIdSqlList, 'TANPA_RESEP')
  const openPrice = await queryOpenPrice(tx, input, outletIdSqlList)
  const orphanBills = await queryOrphanBills(tx, input, outletIdSqlList)
  const duplicateBills = await queryDuplicateBills(tx, input, outletIdSqlList)
  const fnbOnRetail = await queryFnbOnRetail(tx, input, outletIdSqlList)
  const inactiveShifts = await queryInactiveShifts(tx, input, outletIdSqlList)

  return {
    range: summarizeRanges(input.ranges),
    ...capSections({
      staleHarga,
      itemNonaktifTarifBeda,
      selisihHitung,
      nomorKonflik,
      voidDenganRetur,
      gapInvoice,
      attention,
      itemTidakTersedia,
      tanpaResep,
      openPrice,
      orphanBills,
      duplicateBills,
      fnbOnRetail,
      inactiveShifts,
    }),
  }
}

type DashboardAttentionCountsDbRow = {
  flags_count: string | number
  gaps_count: string | number
  att_count: string | number
}

export async function queryDashboardAttentionCounts(
  tx: TenantTx,
  input: {
    tenantId: string
    outletIds: readonly string[]
    ranges: readonly OutletDateRange[]
  },
): Promise<DashboardAttentionCounts> {
  if (input.outletIds.length === 0) {
    return {
      dataFlagsCount: 0,
      openGapsCount: 0,
      openAttentionCount: 0,
      totalNeedsAttention: 0,
    }
  }
  const outletIdSqlList = uuidList(input.outletIds)

  const countsRes = await tx.execute<DashboardAttentionCountsDbRow>(sql`
    SELECT
      (
        SELECT COUNT(*)::bigint
        FROM data_flag df
        WHERE df.tenant_id = ${input.tenantId}::uuid
          AND df.status = 'OPEN'
          AND ${reportDateRangeSql('df', input.ranges)}
          AND df.outlet_id IN (${outletIdSqlList})
      ) AS flags_count,
      (
        SELECT COUNT(*)::bigint
        FROM invoice_gap g
        WHERE g.tenant_id = ${input.tenantId}::uuid
          AND g.status = 'OPEN'
          AND g.outlet_id IN (${outletIdSqlList})
      ) AS gaps_count,
      (
        SELECT COUNT(*)::bigint
        FROM attention_item a
        WHERE a.tenant_id = ${input.tenantId}::uuid
          AND a.status IN ('OPEN', 'ESCALATED')
          AND a.outlet_id IN (${outletIdSqlList})
      ) AS att_count
  `)

  const row = countsRes.rows[0]
  const dataFlagsCount = toSafeReportMoney(row?.flags_count ?? 0)
  const openGapsCount = toSafeReportMoney(row?.gaps_count ?? 0)
  const openAttentionCount = toSafeReportMoney(row?.att_count ?? 0)

  return {
    dataFlagsCount,
    openGapsCount,
    openAttentionCount,
    totalNeedsAttention: dataFlagsCount + openGapsCount + openAttentionCount,
  }
}

type StaleHargaDbRow = {
  flag_id: string
  outlet_id: string
  outlet_code: string
  business_date: string
  sale_id: string
  invoice_no: string
  sale_line_id: string
  sku_code: string
  item_name: string
  qty: string
  unit_price: string | number
  diff_amount: string | number
  customer_phone: string | null
}

async function queryStaleHarga(
  tx: TenantTx,
  input: OpsReportQueryInput,
  outletIdSqlList: SQL,
): Promise<OpsStaleHargaRow[]> {
  // 1. staleHarga (HARGA_STALE)
  const staleRes = await tx.execute<StaleHargaDbRow>(sql`
    SELECT
      df.id AS flag_id,
      df.outlet_id,
      o.code AS outlet_code,
      to_char(df.business_date, 'YYYY-MM-DD') AS business_date,
      s.id AS sale_id,
      s.invoice_no,
      sl.id AS sale_line_id,
      sl.sku_code,
      sl.item_name,
      sl.qty::text AS qty,
      sl.unit_price,
      COALESCE(df.diff_amount, 0)::bigint AS diff_amount,
      s.customer_phone
    FROM data_flag df
    JOIN outlet o ON o.tenant_id = df.tenant_id AND o.id = df.outlet_id
    JOIN sale_line sl ON sl.tenant_id = df.tenant_id AND sl.id = df.entity_id
    JOIN sale s ON s.tenant_id = sl.tenant_id AND s.id = sl.sale_id
    WHERE df.tenant_id = ${input.tenantId}::uuid
      AND df.flag_code = 'HARGA_STALE'
      AND ${reportDateRangeSql('df', input.ranges)}
      AND df.outlet_id IN (${outletIdSqlList})
    ORDER BY df.business_date DESC, s.invoice_no ASC, sl.line_no ASC
    LIMIT ${SECTION_FETCH_LIMIT}
  `)

  const staleHarga: OpsStaleHargaRow[] = staleRes.rows.map((r) => ({
    flagId: r.flag_id,
    outletId: r.outlet_id,
    outletCode: r.outlet_code,
    businessDate: r.business_date,
    saleId: r.sale_id,
    invoiceNo: r.invoice_no,
    saleLineId: r.sale_line_id,
    skuCode: r.sku_code,
    itemName: r.item_name,
    qty: r.qty,
    unitPrice: toSafeReportMoney(r.unit_price),
    diffAmount: toSafeReportMoney(r.diff_amount),
    customerPhone: maskCustomerPhone(r.customer_phone, input.canViewCustomerPhone),
  }))
  return staleHarga
}

type ItemNonaktifTarifBedaDbRow = {
  flag_id: string
  flag_code: string
  outlet_id: string
  outlet_code: string
  business_date: string
  sale_id: string
  invoice_no: string
  sku_code: string | null
  item_name: string | null
  qty: string | null
  unit_price: string | number | null
  diff_amount: string | number | null
  customer_phone: string | null
}

async function queryItemNonaktifTarifBeda(
  tx: TenantTx,
  input: OpsReportQueryInput,
  outletIdSqlList: SQL,
): Promise<OpsFlagLineRow[]> {
  // 2. itemNonaktifTarifBeda (ITEM_NONAKTIF, TARIF_BERBEDA)
  // Two index-friendly branches instead of LEFT JOINs with entity_type in the join condition, which made
  // PostgreSQL scan every sale_line and sale. A flag whose target row is missing yields no row, as before.
  const nonaktifRes = await tx.execute<ItemNonaktifTarifBedaDbRow>(sql`
    SELECT
      u.flag_id,
      u.flag_code,
      u.outlet_id,
      u.outlet_code,
      to_char(u.business_date, 'YYYY-MM-DD') AS business_date,
      u.sale_id,
      u.invoice_no,
      u.sku_code,
      u.item_name,
      u.qty,
      u.unit_price,
      u.diff_amount,
      u.customer_phone
    FROM (
      SELECT
        df.id AS flag_id,
        df.flag_code,
        df.outlet_id,
        o.code AS outlet_code,
        df.business_date,
        df.created_at,
        s.id AS sale_id,
        s.invoice_no,
        sl.sku_code,
        sl.item_name,
        sl.qty::text AS qty,
        sl.unit_price,
        df.diff_amount,
        s.customer_phone
      FROM data_flag df
      JOIN outlet o ON o.tenant_id = df.tenant_id AND o.id = df.outlet_id
      JOIN sale_line sl ON sl.tenant_id = df.tenant_id AND sl.id = df.entity_id
      JOIN sale s ON s.tenant_id = sl.tenant_id AND s.id = sl.sale_id
      WHERE df.tenant_id = ${input.tenantId}::uuid
        AND df.flag_code IN ('ITEM_NONAKTIF', 'TARIF_BERBEDA')
        AND df.entity_type = 'SALE_LINE'
        AND ${reportDateRangeSql('df', input.ranges)}
        AND df.outlet_id IN (${outletIdSqlList})
      UNION ALL
      SELECT
        df.id AS flag_id,
        df.flag_code,
        df.outlet_id,
        o.code AS outlet_code,
        df.business_date,
        df.created_at,
        s.id AS sale_id,
        s.invoice_no,
        NULL::text AS sku_code,
        NULL::text AS item_name,
        NULL::text AS qty,
        NULL::bigint AS unit_price,
        df.diff_amount,
        s.customer_phone
      FROM data_flag df
      JOIN outlet o ON o.tenant_id = df.tenant_id AND o.id = df.outlet_id
      JOIN sale s ON s.tenant_id = df.tenant_id AND s.id = df.entity_id
      WHERE df.tenant_id = ${input.tenantId}::uuid
        AND df.flag_code IN ('ITEM_NONAKTIF', 'TARIF_BERBEDA')
        AND df.entity_type = 'SALE'
        AND ${reportDateRangeSql('df', input.ranges)}
        AND df.outlet_id IN (${outletIdSqlList})
    ) u
    ORDER BY u.business_date DESC, u.created_at DESC
    LIMIT ${SECTION_FETCH_LIMIT}
  `)

  const itemNonaktifTarifBeda: OpsFlagLineRow[] = nonaktifRes.rows.map((r) => ({
    flagId: r.flag_id,
    flagCode: r.flag_code === 'TARIF_BERBEDA' ? 'TARIF_BERBEDA' : 'ITEM_NONAKTIF',
    outletId: r.outlet_id,
    outletCode: r.outlet_code,
    businessDate: r.business_date,
    saleId: r.sale_id,
    invoiceNo: r.invoice_no,
    skuCode: r.sku_code,
    itemName: r.item_name,
    qty: r.qty,
    unitPrice: r.unit_price !== null ? toSafeReportMoney(r.unit_price) : null,
    diffAmount: r.diff_amount !== null ? toSafeReportMoney(r.diff_amount) : null,
    customerPhone: maskCustomerPhone(r.customer_phone, input.canViewCustomerPhone),
  }))
  return itemNonaktifTarifBeda
}

type SelisihHitungDbRow = {
  flag_id: string
  outlet_id: string
  outlet_code: string
  business_date: string
  entity_type: string
  entity_id: string
  doc_no: string
  diff_amount: string | number
  detail: unknown
  customer_phone: string | null
}

async function querySelisihHitung(
  tx: TenantTx,
  input: OpsReportQueryInput,
  outletIdSqlList: SQL,
): Promise<OpsSelisihHitungRow[]> {
  // 3. selisihHitung (SELISIH_HITUNG)
  const selisihRes = await tx.execute<SelisihHitungDbRow>(sql`
    SELECT
      df.id AS flag_id,
      df.outlet_id,
      o.code AS outlet_code,
      to_char(df.business_date, 'YYYY-MM-DD') AS business_date,
      df.entity_type,
      df.entity_id,
      COALESCE(s.invoice_no, cn.cn_no, df.entity_id::text) AS doc_no,
      COALESCE(df.diff_amount, 0)::bigint AS diff_amount,
      df.detail,
      s.customer_phone
    FROM data_flag df
    JOIN outlet o ON o.tenant_id = df.tenant_id AND o.id = df.outlet_id
    LEFT JOIN sale s
      ON s.tenant_id = df.tenant_id
      AND df.entity_type = 'SALE'
      AND s.id = df.entity_id
    LEFT JOIN credit_note cn
      ON cn.tenant_id = df.tenant_id
      AND df.entity_type = 'CREDIT_NOTE'
      AND cn.id = df.entity_id
    WHERE df.tenant_id = ${input.tenantId}::uuid
      AND df.flag_code = 'SELISIH_HITUNG'
      AND ${reportDateRangeSql('df', input.ranges)}
      AND df.outlet_id IN (${outletIdSqlList})
    ORDER BY df.business_date DESC, df.created_at DESC
    LIMIT ${SECTION_FETCH_LIMIT}
  `)

  const selisihHitung: OpsSelisihHitungRow[] = selisihRes.rows.map((r) => ({
    flagId: r.flag_id,
    outletId: r.outlet_id,
    outletCode: r.outlet_code,
    businessDate: r.business_date,
    entityType: r.entity_type === 'CREDIT_NOTE' ? 'CREDIT_NOTE' : 'SALE',
    entityId: r.entity_id,
    invoiceNo: r.doc_no,
    diffAmount: toSafeReportMoney(r.diff_amount),
    clientTotal: readOptionalMoneyFromJson(r.detail, ['client_total', 'clientTotal', 'client']),
    serverTotal: readOptionalMoneyFromJson(r.detail, ['server_total', 'serverTotal', 'server']),
    customerPhone: maskCustomerPhone(r.customer_phone, input.canViewCustomerPhone),
  }))
  return selisihHitung
}

type NomorKonflikDbRow = {
  flag_id: string
  outlet_id: string
  outlet_code: string
  business_date: string
  entity_type: string
  entity_id: string
  doc_no: string
  detail: unknown
  customer_phone: string | null
}

async function queryNomorKonflik(
  tx: TenantTx,
  input: OpsReportQueryInput,
  outletIdSqlList: SQL,
): Promise<OpsNomorKonflikRow[]> {
  // 4. nomorKonflik (NOMOR_KONFLIK)
  const konflikRes = await tx.execute<NomorKonflikDbRow>(sql`
    SELECT
      df.id AS flag_id,
      df.outlet_id,
      o.code AS outlet_code,
      to_char(df.business_date, 'YYYY-MM-DD') AS business_date,
      df.entity_type,
      df.entity_id,
      COALESCE(s.invoice_no, cn.cn_no, df.entity_id::text) AS doc_no,
      df.detail,
      s.customer_phone
    FROM data_flag df
    JOIN outlet o ON o.tenant_id = df.tenant_id AND o.id = df.outlet_id
    LEFT JOIN sale s
      ON s.tenant_id = df.tenant_id
      AND df.entity_type = 'SALE'
      AND s.id = df.entity_id
    LEFT JOIN credit_note cn
      ON cn.tenant_id = df.tenant_id
      AND df.entity_type = 'CREDIT_NOTE'
      AND cn.id = df.entity_id
    WHERE df.tenant_id = ${input.tenantId}::uuid
      AND df.flag_code = 'NOMOR_KONFLIK'
      AND ${reportDateRangeSql('df', input.ranges)}
      AND df.outlet_id IN (${outletIdSqlList})
    ORDER BY df.business_date DESC, df.created_at DESC
    LIMIT ${SECTION_FETCH_LIMIT}
  `)

  const nomorKonflik: OpsNomorKonflikRow[] = konflikRes.rows.map((r) => ({
    flagId: r.flag_id,
    outletId: r.outlet_id,
    outletCode: r.outlet_code,
    businessDate: r.business_date,
    entityType: r.entity_type === 'CREDIT_NOTE' ? 'CREDIT_NOTE' : 'SALE',
    entityId: r.entity_id,
    documentNo: r.doc_no,
    originalNo: readOptionalStringFromJson(r.detail, [
      'original_invoice_no',
      'original_cn_no',
      'original_no',
      'requested_no',
    ]),
    customerPhone: maskCustomerPhone(r.customer_phone, input.canViewCustomerPhone),
  }))
  return nomorKonflik
}

type VoidDenganReturDbRow = {
  flag_id: string
  outlet_id: string
  outlet_code: string
  business_date: string
  sale_id: string
  invoice_no: string
  total_due: string | number
  customer_phone: string | null
}

async function queryVoidDenganRetur(
  tx: TenantTx,
  input: OpsReportQueryInput,
  outletIdSqlList: SQL,
): Promise<OpsVoidDenganReturRow[]> {
  const res = await tx.execute<VoidDenganReturDbRow>(sql`
    SELECT
      df.id AS flag_id,
      df.outlet_id,
      o.code AS outlet_code,
      to_char(df.business_date, 'YYYY-MM-DD') AS business_date,
      s.id AS sale_id,
      s.invoice_no,
      s.total_due,
      s.customer_phone
    FROM data_flag df
    JOIN outlet o ON o.tenant_id = df.tenant_id AND o.id = df.outlet_id
    JOIN sale s ON s.tenant_id = df.tenant_id AND s.id = df.entity_id
    WHERE df.tenant_id = ${input.tenantId}::uuid
      AND df.flag_code = 'VOID_DENGAN_RETUR'
      AND ${reportDateRangeSql('df', input.ranges)}
      AND df.outlet_id IN (${outletIdSqlList})
    ORDER BY df.business_date DESC, df.created_at DESC
    LIMIT ${SECTION_FETCH_LIMIT}
  `)
  return res.rows.map((r) => ({
    flagId: r.flag_id,
    outletId: r.outlet_id,
    outletCode: r.outlet_code,
    businessDate: r.business_date,
    saleId: r.sale_id,
    invoiceNo: r.invoice_no,
    totalDue: toSafeReportMoney(r.total_due),
    customerPhone: maskCustomerPhone(r.customer_phone, input.canViewCustomerPhone),
  }))
}

type GapInvoiceDbRow = {
  gap_id: string
  outlet_id: string
  outlet_code: string
  register_id: string
  register_code: string
  doc_type: string
  period: string
  seq_from: number
  seq_to: number
  origin: string
  status: string
  reason_text: string | null
  detected_at: string
}

async function queryGapInvoice(
  tx: TenantTx,
  input: OpsReportQueryInput,
  outletIdSqlList: SQL,
): Promise<OpsGapInvoiceRow[]> {
  // 5. gapInvoice (invoice_gap status <> 'FILLED')
  const gapRes = await tx.execute<GapInvoiceDbRow>(sql`
    SELECT
      g.id AS gap_id,
      g.outlet_id,
      o.code AS outlet_code,
      g.register_id,
      r.code AS register_code,
      g.doc_type,
      g.period,
      g.seq_from,
      g.seq_to,
      g.origin,
      g.status,
      g.reason_text,
      g.detected_at
    FROM invoice_gap g
    JOIN outlet o ON o.tenant_id = g.tenant_id AND o.id = g.outlet_id
    JOIN cash_master r ON r.tenant_id = g.tenant_id AND r.id = g.register_id
    WHERE g.tenant_id = ${input.tenantId}::uuid
      AND g.status <> 'FILLED'
      AND g.outlet_id IN (${outletIdSqlList})
    ORDER BY g.detected_at DESC, g.seq_from ASC
    LIMIT ${SECTION_FETCH_LIMIT}
  `)

  const gapInvoice: OpsGapInvoiceRow[] = gapRes.rows.map((r) => ({
    gapId: r.gap_id,
    outletId: r.outlet_id,
    outletCode: r.outlet_code,
    registerId: r.register_id,
    registerCode: r.register_code,
    docType: r.doc_type === 'CREDIT_NOTE' ? 'CREDIT_NOTE' : 'INVOICE',
    period: r.period,
    seqFrom: Number(r.seq_from),
    seqTo: Number(r.seq_to),
    origin: r.origin === 'RECOVERY_DECLARED' ? 'RECOVERY_DECLARED' : 'DETECTED',
    status: r.status === 'EXPLAINED' ? 'EXPLAINED' : 'OPEN',
    reasonText: r.reason_text,
    detectedAt: r.detected_at,
  }))
  return gapInvoice
}

type AttentionDbRow = {
  attention_id: string
  outlet_id: string
  outlet_code: string
  register_id: string
  register_code: string | null
  command_id: string
  command_type: string
  reason_class: string
  reason_code: string
  status: string
  payload: unknown
  created_at: string
}

async function queryAttention(
  tx: TenantTx,
  input: OpsReportQueryInput,
  outletIdSqlList: SQL,
): Promise<OpsAttentionRow[]> {
  // 6. attention (attention_item status IN ('OPEN', 'ESCALATED'))
  const attRes = await tx.execute<AttentionDbRow>(sql`
    SELECT
      a.id AS attention_id,
      a.outlet_id,
      o.code AS outlet_code,
      a.register_id,
      r.code AS register_code,
      a.command_id,
      a.command_type,
      a.reason_class,
      a.reason_code,
      a.status,
      a.payload,
      a.created_at
    FROM attention_item a
    JOIN outlet o ON o.tenant_id = a.tenant_id AND o.id = a.outlet_id
    LEFT JOIN cash_master r ON r.tenant_id = a.tenant_id AND r.id = a.register_id
    WHERE a.tenant_id = ${input.tenantId}::uuid
      AND a.status IN ('OPEN', 'ESCALATED')
      AND a.outlet_id IN (${outletIdSqlList})
    ORDER BY a.created_at DESC
    LIMIT ${SECTION_FETCH_LIMIT}
  `)

  const attention: OpsAttentionRow[] = attRes.rows.map((r) => {
    const summary = extractAttentionSummaryFields(r.command_type, r.payload)
    return {
      attentionId: r.attention_id,
      outletId: r.outlet_id,
      outletCode: r.outlet_code,
      registerId: r.register_id,
      registerCode: r.register_code,
      commandId: r.command_id,
      commandType: r.command_type,
      reasonClass: r.reason_class === 'AUTHORIZATION' ? 'AUTHORIZATION' : 'STRUCTURAL',
      reasonCode: r.reason_code,
      status: r.status === 'ESCALATED' ? 'ESCALATED' : 'OPEN',
      invoiceNo: summary.invoiceNo,
      totalDue: summary.totalDue,
      createdAt: r.created_at,
    }
  })
  return attention
}

type ItemTidakTersediaDbRow = {
  flag_id: string
  outlet_id: string
  outlet_code: string
  business_date: string
  sale_id: string
  invoice_no: string
  sale_line_id: string
  sku_code: string
  item_name: string
  qty: string
  unit_price: string | number
  line_gross: string | number
  customer_phone: string | null
}

async function querySaleLineFlag(
  tx: TenantTx,
  input: OpsReportQueryInput,
  outletIdSqlList: SQL,
  flagCode: 'ITEM_TIDAK_TERSEDIA' | 'TANPA_RESEP',
): Promise<OpsItemUnavailableRow[]> {
  // 7. Sale-line flags: itemTidakTersedia (ITEM_TIDAK_TERSEDIA) and tanpaResep (TANPA_RESEP, BR-RCP-006)
  const res = await tx.execute<ItemTidakTersediaDbRow>(sql`
    SELECT
      df.id AS flag_id,
      df.outlet_id,
      o.code AS outlet_code,
      to_char(df.business_date, 'YYYY-MM-DD') AS business_date,
      s.id AS sale_id,
      s.invoice_no,
      sl.id AS sale_line_id,
      sl.sku_code,
      sl.item_name,
      sl.qty::text AS qty,
      sl.unit_price,
      sl.line_gross,
      s.customer_phone
    FROM data_flag df
    JOIN outlet o ON o.tenant_id = df.tenant_id AND o.id = df.outlet_id
    JOIN sale_line sl ON sl.tenant_id = df.tenant_id AND sl.id = df.entity_id
    JOIN sale s ON s.tenant_id = sl.tenant_id AND s.id = sl.sale_id
    WHERE df.tenant_id = ${input.tenantId}::uuid
      AND df.flag_code = ${flagCode}
      AND ${reportDateRangeSql('df', input.ranges)}
      AND df.outlet_id IN (${outletIdSqlList})
    ORDER BY df.business_date DESC, s.invoice_no ASC, sl.line_no ASC
    LIMIT ${SECTION_FETCH_LIMIT}
  `)

  const rows: OpsItemUnavailableRow[] = res.rows.map((r) => ({
    flagId: r.flag_id,
    outletId: r.outlet_id,
    outletCode: r.outlet_code,
    businessDate: r.business_date,
    saleId: r.sale_id,
    invoiceNo: r.invoice_no,
    saleLineId: r.sale_line_id,
    skuCode: r.sku_code,
    itemName: r.item_name,
    qty: r.qty,
    unitPrice: toSafeReportMoney(r.unit_price),
    lineGross: toSafeReportMoney(r.line_gross),
    customerPhone: maskCustomerPhone(r.customer_phone, input.canViewCustomerPhone),
  }))
  return rows
}

type OpenPriceDbRow = {
  sale_line_id: string
  outlet_id: string
  outlet_code: string
  business_date: string
  sale_id: string
  invoice_no: string
  sku_code: string
  item_name: string
  qty: string
  unit_price: string | number
  line_gross: string | number
  cashier_id: string
  cashier_name: string
  customer_phone: string | null
}

async function queryOpenPrice(
  tx: TenantTx,
  input: OpsReportQueryInput,
  outletIdSqlList: SQL,
): Promise<OpsOpenPriceRow[]> {
  // 8. openPrice (sale_line.is_open_price = true on PAID sales)
  const openPriceRes = await tx.execute<OpenPriceDbRow>(sql`
    SELECT
      sl.id AS sale_line_id,
      sl.outlet_id,
      o.code AS outlet_code,
      to_char(sl.business_date, 'YYYY-MM-DD') AS business_date,
      s.id AS sale_id,
      s.invoice_no,
      sl.sku_code,
      sl.item_name,
      sl.qty::text AS qty,
      sl.unit_price,
      sl.line_gross,
      s.created_by AS cashier_id,
      COALESCE(u.display_name, s.created_by::text) AS cashier_name,
      s.customer_phone
    FROM sale_line sl
    JOIN sale s ON s.tenant_id = sl.tenant_id AND s.id = sl.sale_id
    JOIN outlet o ON o.tenant_id = sl.tenant_id AND o.id = sl.outlet_id
    LEFT JOIN app_user u ON u.id = s.created_by
    WHERE sl.tenant_id = ${input.tenantId}::uuid
      AND sl.is_open_price = true
      AND s.status = 'PAID'
      AND ${reportDateRangeSql('sl', input.ranges)}
      AND sl.outlet_id IN (${outletIdSqlList})
    ORDER BY sl.business_date DESC, s.invoice_no ASC, sl.line_no ASC
    LIMIT ${SECTION_FETCH_LIMIT}
  `)

  const openPrice: OpsOpenPriceRow[] = openPriceRes.rows.map((r) => ({
    saleLineId: r.sale_line_id,
    outletId: r.outlet_id,
    outletCode: r.outlet_code,
    businessDate: r.business_date,
    saleId: r.sale_id,
    invoiceNo: r.invoice_no,
    skuCode: r.sku_code,
    itemName: r.item_name,
    qty: r.qty,
    unitPrice: toSafeReportMoney(r.unit_price),
    lineGross: toSafeReportMoney(r.line_gross),
    cashierId: r.cashier_id,
    cashierName: r.cashier_name,
    customerPhone: maskCustomerPhone(r.customer_phone, input.canViewCustomerPhone),
  }))
  return openPrice
}

type OrphanBillsDbRow = {
  bill_id: string
  outlet_id: string
  outlet_code: string
  table_code: string
  bill_ref: string
  status: string
  lease_device_id: string
  lease_device_name: string
  device_revoked_at: string | null
  age_hours: string | number
  estimated_total: string | number
  item_count: string | number
  last_event_at: string
}

async function queryOrphanBills(
  tx: TenantTx,
  input: OpsReportQueryInput,
  outletIdSqlList: SQL,
): Promise<OpsOrphanBillRow[]> {
  // 9. orphanBills: OPEN/SPLIT bills stale > 24h OR leased by a revoked device (RSK-04)
  const orphanRes = await tx.execute<OrphanBillsDbRow>(sql`
    SELECT
      b.id AS bill_id,
      b.outlet_id,
      o.code AS outlet_code,
      ft.code AS table_code,
      b.bill_ref,
      b.status,
      b.lease_device_id,
      d.name AS lease_device_name,
      d.revoked_at::text AS device_revoked_at,
      GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - COALESCE(b.last_event_at, b.occurred_at))) / 3600))::int AS age_hours,
      COALESCE(SUM(ROUND(bi.qty * bi.unit_price)) FILTER (WHERE bi.status = 'ACTIVE'), 0)::bigint AS estimated_total,
      COUNT(bi.id) FILTER (WHERE bi.status = 'ACTIVE')::int AS item_count,
      COALESCE(b.last_event_at, b.occurred_at)::text AS last_event_at
    FROM bill b
    JOIN outlet o ON o.tenant_id = b.tenant_id AND o.id = b.outlet_id
    JOIN fnb_table ft ON ft.tenant_id = b.tenant_id AND ft.id = b.table_id
    JOIN device d ON d.tenant_id = b.tenant_id AND d.id = b.lease_device_id
    LEFT JOIN bill_item bi ON bi.tenant_id = b.tenant_id AND bi.bill_id = b.id
    WHERE b.tenant_id = ${input.tenantId}::uuid
      AND b.outlet_id IN (${outletIdSqlList})
      AND b.status IN ('OPEN', 'SPLIT')
      AND (
        d.revoked_at IS NOT NULL
        OR COALESCE(b.last_event_at, b.occurred_at) < now() - interval '24 hours'
      )
    GROUP BY b.id, o.code, ft.code, d.name, d.revoked_at
    ORDER BY d.revoked_at DESC NULLS LAST, age_hours DESC, b.bill_ref ASC
    LIMIT ${SECTION_FETCH_LIMIT}
  `)

  const orphanBills: OpsOrphanBillRow[] = orphanRes.rows.map((r) => ({
    billId: r.bill_id,
    outletId: r.outlet_id,
    outletCode: r.outlet_code,
    tableCode: r.table_code,
    billRef: r.bill_ref,
    status: r.status === 'SPLIT' ? 'SPLIT' : 'OPEN',
    leaseDeviceId: r.lease_device_id,
    leaseDeviceName: r.lease_device_name,
    deviceRevokedAt: r.device_revoked_at,
    ageHours: Number(r.age_hours),
    estimatedTotal: toSafeReportMoney(r.estimated_total),
    itemCount: Number(r.item_count),
    lastEventAt: r.last_event_at,
  }))
  return orphanBills
}

type DuplicateBillsDbRow = {
  flag_id: string
  outlet_id: string
  outlet_code: string
  business_date: string
  bill_id: string
  detail: unknown
  bill_ref: string | null
  bill_status: string | null
  table_id: string | null
  table_code: string | null
  lease_device_name: string | null
}

async function queryDuplicateBills(
  tx: TenantTx,
  input: OpsReportQueryInput,
  outletIdSqlList: SQL,
): Promise<OpsDuplicateBillRow[]> {
  // 10. duplicateBills (BILL_GANDA_MEJA flags raised when multiple independent open bills share a table)
  const dupRes = await tx.execute<DuplicateBillsDbRow>(sql`
    SELECT
      df.id AS flag_id,
      df.outlet_id,
      o.code AS outlet_code,
      to_char(df.business_date, 'YYYY-MM-DD') AS business_date,
      df.entity_id AS bill_id,
      df.detail,
      b.bill_ref,
      b.status AS bill_status,
      b.table_id,
      ft.code AS table_code,
      d.name AS lease_device_name
    FROM data_flag df
    JOIN outlet o ON o.tenant_id = df.tenant_id AND o.id = df.outlet_id
    LEFT JOIN bill b ON b.tenant_id = df.tenant_id AND b.id = df.entity_id
    LEFT JOIN fnb_table ft ON ft.tenant_id = df.tenant_id AND ft.id = b.table_id
    LEFT JOIN device d ON d.tenant_id = df.tenant_id AND d.id = b.lease_device_id
    WHERE df.tenant_id = ${input.tenantId}::uuid
      AND df.flag_code = 'BILL_GANDA_MEJA'
      AND ${reportDateRangeSql('df', input.ranges)}
      AND df.outlet_id IN (${outletIdSqlList})
    ORDER BY df.business_date DESC, o.code ASC, b.bill_ref ASC
    LIMIT ${SECTION_FETCH_LIMIT}
  `)

  const duplicateBills: OpsDuplicateBillRow[] = dupRes.rows.map((r) => ({
    flagId: r.flag_id,
    outletId: r.outlet_id,
    outletCode: r.outlet_code,
    businessDate: r.business_date,
    tableId: r.table_id ?? readOptionalStringFromJson(r.detail, ['table_id']),
    tableCode: r.table_code,
    billId: r.bill_id,
    billRef: r.bill_ref,
    openCount: readOptionalMoneyFromJson(r.detail, ['open_count']) ?? 2,
    billStatus: r.bill_status,
    leaseDeviceName: r.lease_device_name,
  }))
  return duplicateBills
}

type FnbOnRetailDbRow = {
  flag_id: string
  outlet_id: string
  outlet_code: string
  business_date: string
  bill_id: string
  bill_ref: string | null
  bill_status: string | null
  table_code: string | null
  lease_device_name: string | null
}

async function queryFnbOnRetail(
  tx: TenantTx,
  input: OpsReportQueryInput,
  outletIdSqlList: SQL,
): Promise<OpsFnbOnRetailRow[]> {
  // 11. fnbOnRetail (TIPE_USAHA_BERUBAH flags: F&B bills accepted while the tenant is RETAIL)
  const res = await tx.execute<FnbOnRetailDbRow>(sql`
    SELECT
      df.id AS flag_id,
      df.outlet_id,
      o.code AS outlet_code,
      to_char(df.business_date, 'YYYY-MM-DD') AS business_date,
      df.entity_id AS bill_id,
      b.bill_ref,
      b.status AS bill_status,
      ft.code AS table_code,
      d.name AS lease_device_name
    FROM data_flag df
    JOIN outlet o ON o.tenant_id = df.tenant_id AND o.id = df.outlet_id
    LEFT JOIN bill b ON b.tenant_id = df.tenant_id AND b.id = df.entity_id
    LEFT JOIN fnb_table ft ON ft.tenant_id = df.tenant_id AND ft.id = b.table_id
    LEFT JOIN device d ON d.tenant_id = df.tenant_id AND d.id = b.lease_device_id
    WHERE df.tenant_id = ${input.tenantId}::uuid
      AND df.flag_code = 'TIPE_USAHA_BERUBAH'
      AND ${reportDateRangeSql('df', input.ranges)}
      AND df.outlet_id IN (${outletIdSqlList})
    ORDER BY df.business_date DESC, o.code ASC, b.bill_ref ASC
    LIMIT ${SECTION_FETCH_LIMIT}
  `)

  return res.rows.map((r) => ({
    flagId: r.flag_id,
    outletId: r.outlet_id,
    outletCode: r.outlet_code,
    businessDate: r.business_date,
    billId: r.bill_id,
    billRef: r.bill_ref,
    tableCode: r.table_code,
    billStatus: r.bill_status,
    leaseDeviceName: r.lease_device_name,
  }))
}

type InactiveShiftDbRow = {
  flag_id: string
  outlet_id: string
  outlet_code: string
  business_date: string
  shift_id: string
  register_code: string | null
  cashier_name: string
  opening_cash: string | number
  outlet_inactive: boolean
  register_inactive: boolean
}

async function queryInactiveShifts(
  tx: TenantTx,
  input: OpsReportQueryInput,
  outletIdSqlList: SQL,
): Promise<OpsInactiveShiftRow[]> {
  const res = await tx.execute<InactiveShiftDbRow>(sql`
    SELECT
      df.id AS flag_id,
      df.outlet_id,
      o.code AS outlet_code,
      to_char(df.business_date, 'YYYY-MM-DD') AS business_date,
      df.entity_id AS shift_id,
      cm.code AS register_code,
      COALESCE(u.display_name, s.created_by::text) AS cashier_name,
      s.opening_cash,
      COALESCE((df.detail->>'outlet_inactive')::boolean, false) AS outlet_inactive,
      COALESCE((df.detail->>'register_inactive')::boolean, false) AS register_inactive
    FROM data_flag df
    JOIN outlet o ON o.tenant_id = df.tenant_id AND o.id = df.outlet_id
    JOIN cash_cashier s ON s.tenant_id = df.tenant_id AND s.id = df.entity_id
    LEFT JOIN cash_master cm ON cm.tenant_id = df.tenant_id AND cm.id = s.register_id
    LEFT JOIN app_user u ON u.id = s.created_by
    WHERE df.tenant_id = ${input.tenantId}::uuid
      AND df.flag_code = 'SHIFT_NONAKTIF'
      AND ${reportDateRangeSql('df', input.ranges)}
      AND df.outlet_id IN (${outletIdSqlList})
    ORDER BY df.business_date DESC, o.code ASC, cm.code ASC
    LIMIT ${SECTION_FETCH_LIMIT}
  `)

  return res.rows.map((r) => ({
    flagId: r.flag_id,
    outletId: r.outlet_id,
    outletCode: r.outlet_code,
    businessDate: r.business_date,
    shiftId: r.shift_id,
    registerCode: r.register_code,
    cashierName: r.cashier_name,
    openingCash: toSafeReportMoney(r.opening_cash),
    outletInactive: r.outlet_inactive,
    registerInactive: r.register_inactive,
  }))
}
