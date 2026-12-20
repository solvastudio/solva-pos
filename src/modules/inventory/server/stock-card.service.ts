import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { defaultRangeEndingAt, type DateRange } from '~/lib/contracts/report-range'
import { toCsv } from '~/lib/format/csv'
import { normalizeQty, parseQty } from '~/lib/kernel'
import { requireActorPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { AppError } from '~/server/error-classify'
import { uuidList, withTenant, type TenantTx } from '~/server/db'
import { nowIsoFrom } from '~/server/service-deps'
import type { MovementType, StockSourceType } from '../domain/movement-types'
import { outletBusinessDateNow } from './gr-context.repo'
import { assertOutletInScope, scopeOf } from './outlet-scope'

export const STOCK_CARD_PAGE_SIZE = 100
export const STOCK_CARD_CSV_MAX = 10_000

export interface StockCardRow {
  readonly id: string
  /** MOVEMENT = stock_movement row; COGS = cogs_adjustment row (does not change the balance). */
  readonly kind: 'MOVEMENT' | 'COGS'
  readonly processedAt: string
  readonly businessDate: string
  /** null for COGS rows. */
  readonly movementType: MovementType | null
  readonly sourceType: StockSourceType
  readonly docNo: string | null
  /** Base units, canonical; null for COGS rows. */
  readonly qtyDelta: string | null
  /**
   * null without `inventory.view_cost`, and (like `valueAfter`) for movements made while the cost was unknown
   * (BR-HPP-014). For COGS rows this is the adjustment amount.
   */
  readonly valueDelta: number | null
  readonly qtyAfter: string | null
  readonly valueAfter: number | null
}

export interface StockCardResult {
  readonly skuCode: string
  readonly productName: string
  readonly baseUomCode: string
  readonly outletCode: string
  readonly outletName: string
  /** The business-date range the rows cover. */
  readonly range: DateRange
  readonly rows: readonly StockCardRow[]
  readonly hasNext: boolean
}

export interface StockCardQuery {
  readonly outletId: string
  readonly skuId: string
  readonly from?: string
  readonly to?: string
  readonly page?: number
}

export interface StockCardDeps {
  /** Test seam for the current instant (used for the default range). */
  readonly nowIso?: () => string
}

/** A card query whose range is resolved. */
type ResolvedCardQuery = StockCardQuery & DateRange

async function resolveCardRange(
  tx: TenantTx,
  tenantId: string,
  q: StockCardQuery,
  deps?: StockCardDeps,
): Promise<DateRange> {
  if (q.from !== undefined && q.to !== undefined) return { from: q.from, to: q.to }
  const today = await outletBusinessDateNow(tx, tenantId, q.outletId, nowIsoFrom(deps))
  return defaultRangeEndingAt(today)
}

interface RawCardRow {
  readonly kind: 'MOVEMENT' | 'COGS'
  readonly id: string
  readonly processed_at: string | Date
  readonly business_date: string
  readonly movement_type: MovementType | null
  readonly source_type: StockSourceType
  readonly source_id: string
  readonly qty_delta: string | null
  readonly value_delta: string | number | null
  readonly qty_after: string | null
  readonly value_after: string | number | null
  readonly cost_basis: string | null
}

const DOC_LOOKUP: Partial<Record<StockSourceType, { line: string; doc: string; fk: string; docNo: string }>> = {
  SALE_LINE: { line: 'sale_line', doc: 'sale', fk: 'sale_id', docNo: 'invoice_no' },
  CREDIT_NOTE_LINE: { line: 'credit_note_line', doc: 'credit_note', fk: 'credit_note_id', docNo: 'cn_no' },
  GR_LINE: { line: 'goods_receipt_line', doc: 'goods_receipt', fk: 'goods_receipt_id', docNo: 'doc_no' },
  TRANSFER_LINE: { line: 'transfer_line', doc: 'transfer', fk: 'transfer_id', docNo: 'doc_no' },
  STOCKTAKE_LINE: { line: 'stocktake_line', doc: 'stocktake', fk: 'stocktake_id', docNo: 'doc_no' },
  GRA_LINE: { line: 'gr_adjustment_line', doc: 'gr_adjustment', fk: 'gr_adjustment_id', docNo: 'doc_no' },
  GRR_LINE: { line: 'purchase_return_line', doc: 'purchase_return', fk: 'purchase_return_id', docNo: 'doc_no' },
  ADJ_LINE: { line: 'stock_adjustment_line', doc: 'stock_adjustment', fk: 'stock_adjustment_id', docNo: 'doc_no' },
  PRODUCTION_LINE: { line: 'production_order_line', doc: 'production_order', fk: 'production_order_id', docNo: 'doc_no' },
  // The output movement's source is the document itself, so the "line" is the document.
  PRODUCTION_OUTPUT: { line: 'production_order', doc: 'production_order', fk: 'id', docNo: 'doc_no' },
}

async function queryCardRows(
  tx: TenantTx,
  tenantId: string,
  q: ResolvedCardQuery,
  canViewCost: boolean,
  limit: number,
  offset: number,
): Promise<RawCardRow[]> {
  const res = await tx.execute<Record<string, unknown>>(sql`
    SELECT x.kind, x.id, x.processed_at, x.business_date, x.movement_type, x.source_type, x.source_id,
           x.qty_delta, x.value_delta, x.qty_after, x.value_after, x.cost_basis
    FROM (
      SELECT 'MOVEMENT' AS kind, m.id, m.processed_at, m.business_date::text AS business_date,
             m.movement_type, m.source_type, m.source_id,
             m.qty_delta::text AS qty_delta, m.value_delta, m.qty_after::text AS qty_after, m.value_after,
             m.cost_basis, m.bal_seq AS seq
      FROM stock_movement m
      WHERE m.tenant_id = ${tenantId}::uuid
        AND m.outlet_id = ${q.outletId}::uuid
        AND m.sku_id = ${q.skuId}::uuid
        AND m.business_date BETWEEN ${q.from}::date AND ${q.to}::date
      UNION ALL
      SELECT 'COGS' AS kind, c.id, c.processed_at, c.business_date::text AS business_date,
             NULL::text AS movement_type, c.source_type, c.source_id,
             NULL::text AS qty_delta, c.amount AS value_delta, NULL::text AS qty_after, NULL::bigint AS value_after,
             NULL::text AS cost_basis, NULL::bigint AS seq
      FROM cogs_adjustment c
      WHERE ${canViewCost}
        AND c.tenant_id = ${tenantId}::uuid
        AND c.outlet_id = ${q.outletId}::uuid
        AND c.sku_id = ${q.skuId}::uuid
        AND c.business_date BETWEEN ${q.from}::date AND ${q.to}::date
    ) x
    ORDER BY x.processed_at ASC, (x.kind = 'COGS') ASC, x.seq ASC NULLS LAST, x.id ASC
    LIMIT ${limit} OFFSET ${offset}
  `)
  return res.rows as unknown as RawCardRow[]
}

/** A cost backfill has no document of its own; this finds the line that brought the price. */
async function loadBackfillSources(
  tx: TenantTx,
  tenantId: string,
  ids: readonly string[],
): Promise<readonly { id: string; source_type: string; source_id: string }[]> {
  if (ids.length === 0) return []
  const res = await tx.execute<{ id: string; source_type: string; source_id: string }>(sql`
    SELECT id, source_type, source_id FROM cost_backfill
    WHERE tenant_id = ${tenantId}::uuid
      AND id IN (${uuidList(ids)})
  `)
  return res.rows
}

async function loadDocNos(
  tx: TenantTx,
  tenantId: string,
  rows: readonly RawCardRow[],
): Promise<Map<string, string>> {
  const backfills = await loadBackfillSources(
    tx,
    tenantId,
    rows.filter((r) => r.source_type === 'COST_BACKFILL').map((r) => r.source_id),
  )
  const sources = [
    ...rows.map((r) => ({ type: r.source_type, id: r.source_id })),
    ...backfills.map((b) => ({ type: b.source_type as StockSourceType, id: b.source_id })),
  ]
  const byType = new Map<StockSourceType, Set<string>>()
  for (const s of sources) {
    if (!DOC_LOOKUP[s.type]) continue
    let set = byType.get(s.type)
    if (!set) {
      set = new Set()
      byType.set(s.type, set)
    }
    set.add(s.id)
  }

  const out = new Map<string, string>()
  for (const [sourceType, idSet] of byType) {
    const cfg = DOC_LOOKUP[sourceType]!
    const ids = [...idSet]
    if (ids.length === 0) continue
    const res = await tx.execute<{ id: string; doc_no: string }>(sql`
      SELECT l.id, d.${sql.identifier(cfg.docNo)} AS doc_no
      FROM ${sql.identifier(cfg.line)} l
      JOIN ${sql.identifier(cfg.doc)} d
        ON d.tenant_id = l.tenant_id AND d.id = l.${sql.identifier(cfg.fk)}
      WHERE l.tenant_id = ${tenantId}::uuid
        AND l.id IN (${uuidList(ids)})
    `)
    for (const r of res.rows) {
      out.set(r.id, r.doc_no)
    }
  }
  for (const b of backfills) {
    const docNo = out.get(b.source_id)
    if (docNo) out.set(b.id, docNo)
  }
  return out
}

async function loadHeader(
  tx: TenantTx,
  tenantId: string,
  outletId: string,
  skuId: string,
): Promise<{ skuCode: string; productName: string; baseUomCode: string; outletCode: string; outletName: string }> {
  const skuRes = await tx.execute<{ sku_code: string; product_name: string; base_uom_code: string }>(sql`
    SELECT s.sku_code, p.name AS product_name, u.code AS base_uom_code
    FROM sku s
    JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
    JOIN uom u ON u.tenant_id = p.tenant_id AND u.id = p.base_uom_id
    WHERE s.tenant_id = ${tenantId}::uuid AND s.id = ${skuId}::uuid
    LIMIT 1
  `)
  const sku = skuRes.rows[0]
  if (!sku) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.skuInvalid')

  const outletRes = await tx.execute<{ code: string; name: string }>(sql`
    SELECT code, name FROM outlet
    WHERE tenant_id = ${tenantId}::uuid AND id = ${outletId}::uuid
    LIMIT 1
  `)
  const outlet = outletRes.rows[0]
  if (!outlet) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.outletNotFound')

  return {
    skuCode: sku.sku_code,
    productName: sku.product_name,
    baseUomCode: sku.base_uom_code,
    outletCode: outlet.code,
    outletName: outlet.name,
  }
}

function mapCardRow(
  r: RawCardRow,
  docNos: ReadonlyMap<string, string>,
  canViewCost: boolean,
): StockCardRow {
  // An unknown cost is stored as 0; showing that 0 would read as "free".
  const showValue = canViewCost && r.cost_basis !== 'UNKNOWN'
  return {
    id: r.id,
    kind: r.kind,
    processedAt: r.processed_at instanceof Date ? r.processed_at.toISOString() : String(r.processed_at),
    businessDate: r.business_date,
    movementType: r.movement_type,
    sourceType: r.source_type,
    docNo: docNos.get(r.source_id) ?? null,
    qtyDelta: r.qty_delta === null ? null : normalizeQty(parseQty(r.qty_delta)),
    valueDelta: !showValue || r.value_delta === null ? null : Number(r.value_delta),
    qtyAfter: r.qty_after === null ? null : normalizeQty(parseQty(r.qty_after)),
    valueAfter: !showValue || r.value_after === null ? null : Number(r.value_after),
  }
}

function assertValidCardQuery(actor: IdentityAuthActor, q: StockCardQuery): boolean {
  requireActorPermission(actor, 'report.view', { outletId: q.outletId })
  assertOutletInScope(scopeOf(actor), q.outletId)
  if ((q.from === undefined) !== (q.to === undefined)) {
    throw new AppError('VALIDATION_FAILED', 'admin.stock.err.dateInvalid')
  }
  if (q.from !== undefined && q.to !== undefined && q.from > q.to) {
    throw new AppError('VALIDATION_FAILED', 'admin.stock.err.dateInvalid')
  }
  return actor.permissions.has('inventory.view_cost')
}

/** Stock card (FR-INV-018, DESIGN SCR-A18): movements + COGS adjustments for one SKU × outlet, oldest first. */
export async function getStockCard(
  actor: IdentityAuthActor,
  q: StockCardQuery,
  deps?: StockCardDeps,
): Promise<StockCardResult> {
  const canViewCost = assertValidCardQuery(actor, q)
  const page = Math.max(0, q.page ?? 0)
  return withTenant(actor.tenantId, async (tx) => {
    const header = await loadHeader(tx, actor.tenantId, q.outletId, q.skuId)
    const range = await resolveCardRange(tx, actor.tenantId, q, deps)
    const raw = await queryCardRows(
      tx,
      actor.tenantId,
      { ...q, ...range },
      canViewCost,
      STOCK_CARD_PAGE_SIZE + 1,
      page * STOCK_CARD_PAGE_SIZE,
    )
    const hasNext = raw.length > STOCK_CARD_PAGE_SIZE
    const slice = hasNext ? raw.slice(0, STOCK_CARD_PAGE_SIZE) : raw
    const docNos = await loadDocNos(tx, actor.tenantId, slice)
    return {
      ...header,
      range,
      rows: slice.map((r) => mapCardRow(r, docNos, canViewCost)),
      hasNext,
    }
  })
}

/** CSV export of the stock card (max 10 000 rows; more → narrow the date range). */
export async function exportStockCardCsv(
  actor: IdentityAuthActor,
  q: StockCardQuery,
  deps?: StockCardDeps,
): Promise<{ csv: string; filename: string }> {
  const canViewCost = assertValidCardQuery(actor, q)
  return withTenant(actor.tenantId, async (tx) => {
    const header = await loadHeader(tx, actor.tenantId, q.outletId, q.skuId)
    const range = await resolveCardRange(tx, actor.tenantId, q, deps)
    const raw = await queryCardRows(tx, actor.tenantId, { ...q, ...range }, canViewCost, STOCK_CARD_CSV_MAX + 1, 0)
    if (raw.length > STOCK_CARD_CSV_MAX) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.card.csvTooMany')
    }
    const docNos = await loadDocNos(tx, actor.tenantId, raw)
    const rows = raw.map((r) => mapCardRow(r, docNos, canViewCost))

    const headers = canViewCost
      ? [
          'processed_at',
          'business_date',
          'kind',
          'movement_type',
          'doc_no',
          'qty_delta',
          'value_delta',
          'qty_after',
          'value_after',
        ]
      : ['processed_at', 'business_date', 'kind', 'movement_type', 'doc_no', 'qty_delta', 'qty_after']

    const csvRows = rows.map((r) =>
      canViewCost
        ? [
            r.processedAt,
            r.businessDate,
            r.kind,
            r.movementType ?? '',
            r.docNo ?? '',
            r.qtyDelta ?? '',
            r.valueDelta ?? '',
            r.qtyAfter ?? '',
            r.valueAfter ?? '',
          ]
        : [r.processedAt, r.businessDate, r.kind, r.movementType ?? '', r.docNo ?? '', r.qtyDelta ?? '', r.qtyAfter ?? ''],
    )

    return {
      csv: toCsv(csvRows, headers, { withBom: true }),
      filename: `solva-stock-card-${header.skuCode}-${header.outletCode}-${range.from}-${range.to}.csv`,
    }
  })
}
