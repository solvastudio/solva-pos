import '@tanstack/react-start/server-only'
import { and, asc, desc, eq, gte, lte, or, sql } from 'drizzle-orm'
import { STOCK_DOC_PAGE_SIZE, type StockDocListQuery } from '~/lib/contracts/inventory'
import { isUuid, normalizeQty, parseQty, subQty } from '~/lib/kernel'
import {
  requireActorPermission,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { AppError } from '~/server/error-classify'
import { withTenant } from '~/server/db'
import { nowIsoFrom } from '~/server/service-deps'
import { assertOutletInScope, outletInScopeSql, scopeOf } from './outlet-scope'
import { loadSkuNames } from './stock-doc-common'
import { lineSkuMatch, searchPattern, type PagedRows } from './stock-doc-list'
import { resolveDocDateWindow } from './stock-doc-window'
import {
  stocktake as stocktakeTable,
  stocktakeLine as stocktakeLineTable,
  transfer as transferTable,
} from './schema'

/** Read-only data for admin page SCR-A06 (transfer list, stocktake, and stocktake line details). */

export interface TransferListRow {
  readonly id: string
  readonly docNo: string
  readonly status: string
  readonly fromOutletId: string
  readonly toOutletId: string
  readonly businessDate: string
  readonly cancelReason: string | null
}

/** Transfer destination option; `legalEntityId` lets the form keep only same-entity outlets (BR-TRF-005). */
export interface TransferDestinationView {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly legalEntityId: string
}

/** Active outlets (any scope) with their legal entity; the form keeps only outlets of the source's legal entity (BR-TRF-005). */
export async function listTransferDestinations(actor: IdentityAuthActor): Promise<TransferDestinationView[]> {
  requireActorPermission(actor, 'inventory.manage')
  return withTenant(actor.tenantId, async (tx) => {
    const res = await tx.execute<{ id: string; code: string; name: string; legal_entity_id: string }>(sql`
      SELECT id, code, name, legal_entity_id FROM outlet
      WHERE tenant_id = ${actor.tenantId}::uuid AND deleted_at IS NULL AND is_active
      ORDER BY code, name
    `)
    return res.rows.map((r) => ({ id: r.id, code: r.code, name: r.name, legalEntityId: r.legal_entity_id }))
  })
}

export async function listTransfers(actor: IdentityAuthActor, filter: { outletId?: string } = {}): Promise<TransferListRow[]> {
  requireActorPermission(actor, 'inventory.manage')
  const scope = scopeOf(actor)
  if (filter.outletId) {
    assertOutletInScope(scope, filter.outletId)
  }
  return withTenant(actor.tenantId, async (tx) => {
    const rows = await tx
      .select({
        id: transferTable.id,
        docNo: transferTable.docNo,
        status: transferTable.status,
        fromOutletId: transferTable.outletId,
        toOutletId: transferTable.toOutletId,
        businessDate: transferTable.businessDate,
        cancelReason: transferTable.cancelReason,
      })
      .from(transferTable)
      .where(
        and(
          filter.outletId
            ? sql`(${transferTable.outletId} = ${filter.outletId}::uuid OR ${transferTable.toOutletId} = ${filter.outletId}::uuid)`
            : sql`true`,
          scope === null
            ? sql`true`
            : sql`(${outletInScopeSql(sql`${transferTable.outletId}`, scope)} OR ${outletInScopeSql(sql`${transferTable.toOutletId}`, scope)})`,
        ),
      )
      .orderBy(desc(transferTable.businessDate), asc(transferTable.docNo))
      .limit(200)
    return rows
  })
}

export async function listTransfersPage(
  actor: IdentityAuthActor,
  query: StockDocListQuery,
  deps?: { nowIso?: () => string },
): Promise<PagedRows<TransferListRow>> {
  requireActorPermission(actor, 'inventory.manage')
  const scope = scopeOf(actor)
  if (query.outletId) assertOutletInScope(scope, query.outletId)
  if (scope !== null && scope.length === 0) return { rows: [], total: 0 }
  const pattern = searchPattern(query.q)
  const page = query.page ?? 1
  return withTenant(actor.tenantId, async (tx) => {
    const listWindow = await resolveDocDateWindow(tx, actor.tenantId, scope, query, nowIsoFrom(deps))
    const rows = await tx
      .select({
        id: transferTable.id,
        docNo: transferTable.docNo,
        status: transferTable.status,
        fromOutletId: transferTable.outletId,
        toOutletId: transferTable.toOutletId,
        businessDate: transferTable.businessDate,
        cancelReason: transferTable.cancelReason,
        total: sql<number>`count(*) OVER ()`.mapWith(Number),
      })
      .from(transferTable)
      .where(
        and(
          eq(transferTable.tenantId, actor.tenantId),
          query.outletId
            ? sql`(${transferTable.outletId} = ${query.outletId}::uuid OR ${transferTable.toOutletId} = ${query.outletId}::uuid)`
            : sql`true`,
          scope === null
            ? sql`true`
            : sql`(${outletInScopeSql(sql`${transferTable.outletId}`, scope)} OR ${outletInScopeSql(sql`${transferTable.toOutletId}`, scope)})`,
          query.status ? eq(transferTable.status, query.status) : sql`true`,
          gte(transferTable.businessDate, listWindow.dateFrom),
          lte(transferTable.businessDate, listWindow.dateTo),
          pattern
            ? or(
                sql`${transferTable.docNo} ILIKE ${pattern} ESCAPE '\\'`,
                lineSkuMatch('transfer_line', 'transfer_id', sql`${transferTable.id}`, sql`${transferTable.tenantId}`, pattern),
              )
            : sql`true`,
        ),
      )
      .orderBy(desc(transferTable.businessDate), desc(transferTable.docNo), desc(transferTable.id))
      .limit(STOCK_DOC_PAGE_SIZE)
      .offset((page - 1) * STOCK_DOC_PAGE_SIZE)
    return {
      rows: rows.map(({ total: _total, ...r }) => r),
      total: rows[0]?.total ?? 0,
      window: listWindow,
    }
  })
}

export interface StocktakeListRow {
  readonly id: string
  readonly docNo: string
  readonly status: string
  readonly outletId: string
  readonly scope: string
  readonly businessDate: string
  readonly postedAt: string | null
  readonly cancelReason: string | null
}

export async function listStocktakes(actor: IdentityAuthActor, filter: { outletId?: string } = {}): Promise<StocktakeListRow[]> {
  requireActorPermission(actor, 'inventory.manage')
  const scope = scopeOf(actor)
  if (filter.outletId) {
    assertOutletInScope(scope, filter.outletId)
  }
  return withTenant(actor.tenantId, async (tx) => {
    const base = tx
      .select({
        id: stocktakeTable.id,
        docNo: stocktakeTable.docNo,
        status: stocktakeTable.status,
        outletId: stocktakeTable.outletId,
        scope: stocktakeTable.scope,
        businessDate: stocktakeTable.businessDate,
        postedAt: stocktakeTable.postedAt,
        cancelReason: stocktakeTable.cancelReason,
      })
      .from(stocktakeTable)
    const rows = await base
      .where(
        and(
          filter.outletId ? eq(stocktakeTable.outletId, filter.outletId) : undefined,
          scope === null ? undefined : outletInScopeSql(sql`${stocktakeTable.outletId}`, scope),
        ),
      )
      .orderBy(desc(stocktakeTable.businessDate))
      .limit(200)
    return rows
  })
}

export async function listStocktakesPage(
  actor: IdentityAuthActor,
  query: StockDocListQuery,
  deps?: { nowIso?: () => string },
): Promise<PagedRows<StocktakeListRow>> {
  requireActorPermission(actor, 'inventory.manage')
  const scope = scopeOf(actor)
  if (query.outletId) assertOutletInScope(scope, query.outletId)
  if (scope !== null && scope.length === 0) return { rows: [], total: 0 }
  const pattern = searchPattern(query.q)
  const page = query.page ?? 1
  return withTenant(actor.tenantId, async (tx) => {
    const listWindow = await resolveDocDateWindow(tx, actor.tenantId, scope, query, nowIsoFrom(deps))
    const rows = await tx
      .select({
        id: stocktakeTable.id,
        docNo: stocktakeTable.docNo,
        status: stocktakeTable.status,
        outletId: stocktakeTable.outletId,
        scope: stocktakeTable.scope,
        businessDate: stocktakeTable.businessDate,
        postedAt: stocktakeTable.postedAt,
        cancelReason: stocktakeTable.cancelReason,
        total: sql<number>`count(*) OVER ()`.mapWith(Number),
      })
      .from(stocktakeTable)
      .where(
        and(
          eq(stocktakeTable.tenantId, actor.tenantId),
          query.outletId ? eq(stocktakeTable.outletId, query.outletId) : sql`true`,
          scope === null ? sql`true` : outletInScopeSql(sql`${stocktakeTable.outletId}`, scope),
          query.status ? eq(stocktakeTable.status, query.status) : sql`true`,
          gte(stocktakeTable.businessDate, listWindow.dateFrom),
          lte(stocktakeTable.businessDate, listWindow.dateTo),
          pattern
            ? or(
                sql`${stocktakeTable.docNo} ILIKE ${pattern} ESCAPE '\\'`,
                lineSkuMatch('stocktake_line', 'stocktake_id', sql`${stocktakeTable.id}`, sql`${stocktakeTable.tenantId}`, pattern),
              )
            : sql`true`,
        ),
      )
      .orderBy(desc(stocktakeTable.businessDate), desc(stocktakeTable.docNo), desc(stocktakeTable.id))
      .limit(STOCK_DOC_PAGE_SIZE)
      .offset((page - 1) * STOCK_DOC_PAGE_SIZE)
    return {
      rows: rows.map(({ total: _total, ...r }) => r),
      total: rows[0]?.total ?? 0,
      window: listWindow,
    }
  })
}

export interface StocktakeLineView {
  readonly lineId: string
  readonly skuId: string
  /** Current catalog labels, read regardless of SKU status so old documents stay readable. */
  readonly skuCode: string
  readonly productName: string
  readonly snapshotQty: string
  readonly countedQty: string | null
  /** Count difference (counted − snapshot) once counted; `null` until then. */
  readonly deltaQty: string | null
  readonly deltaValue: number | null
}

export interface StocktakeDetail {
  readonly id: string
  readonly docNo: string
  readonly status: string
  readonly outletId: string
  readonly lines: readonly StocktakeLineView[]
}

export async function getStocktake(actor: IdentityAuthActor, id: string): Promise<StocktakeDetail> {
  requireActorPermission(actor, 'inventory.manage')
  const canViewCost = actor.permissions.has('inventory.view_cost')
  if (!isUuid(id)) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.stocktakeNotFound')
  return withTenant(actor.tenantId, async (tx) => {
    const [head] = await tx
      .select({ id: stocktakeTable.id, docNo: stocktakeTable.docNo, status: stocktakeTable.status, outletId: stocktakeTable.outletId })
      .from(stocktakeTable)
      .where(eq(stocktakeTable.id, id))
    if (!head) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.stocktakeNotFound')
    assertOutletInScope(scopeOf(actor), head.outletId)
    const lines = await tx
      .select({
        lineId: stocktakeLineTable.id,
        skuId: stocktakeLineTable.skuId,
        snapshotQty: stocktakeLineTable.snapshotQty,
        countedQty: stocktakeLineTable.countedQty,
        deltaValue: stocktakeLineTable.deltaValue,
      })
      .from(stocktakeLineTable)
      .where(eq(stocktakeLineTable.stocktakeId, id))
      .orderBy(asc(stocktakeLineTable.id))
    const names = await loadSkuNames(tx, actor.tenantId, lines.map((l) => l.skuId))
    return {
      id: head.id,
      docNo: head.docNo,
      status: head.status,
      outletId: head.outletId,
      lines: lines.map((l) => {
        const snapshot = parseQty(String(l.snapshotQty))
        const counted = l.countedQty === null ? null : parseQty(String(l.countedQty))
        return {
          lineId: l.lineId,
          skuId: l.skuId,
          skuCode: names.get(l.skuId)?.skuCode ?? '',
          productName: names.get(l.skuId)?.productName ?? '',
          snapshotQty: normalizeQty(snapshot),
          countedQty: counted === null ? null : normalizeQty(counted),
          deltaQty: counted === null ? null : normalizeQty(subQty(counted, snapshot)),
          deltaValue:
            !canViewCost || l.deltaValue === null || l.deltaValue === undefined ? null : Number(l.deltaValue),
        }
      }),
    }
  })
}

export interface TransferLineView {
  readonly lineId: string
  readonly skuId: string
  /** Current catalog labels, read regardless of SKU status so old documents stay readable. */
  readonly skuCode: string
  readonly productName: string
  readonly uomId: string
  readonly uomCode: string
  readonly qtyInput: string
  readonly qtySentBase: string
  readonly valueSent: number | null
  readonly qtyReceivedBase: string | null
}

export interface TransferDetail {
  readonly id: string
  readonly docNo: string
  readonly status: string
  readonly fromOutletId: string
  readonly toOutletId: string
  readonly businessDate: string
  readonly note: string | null
  readonly cancelReason: string | null
  readonly lines: readonly TransferLineView[]
}

/** Transfer details with its lines (for the receipt or draft dialog). */
export async function getTransfer(actor: IdentityAuthActor, id: string): Promise<TransferDetail> {
  requireActorPermission(actor, 'inventory.manage')
  const canViewCost = actor.permissions.has('inventory.view_cost')
  if (!isUuid(id)) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.transferNotFound')
  return withTenant(actor.tenantId, async (tx) => {
    const [head] = await tx
      .select({
        id: transferTable.id,
        docNo: transferTable.docNo,
        status: transferTable.status,
        fromOutletId: transferTable.outletId,
        toOutletId: transferTable.toOutletId,
        businessDate: transferTable.businessDate,
        note: transferTable.note,
        cancelReason: transferTable.cancelReason,
      })
      .from(transferTable)
      .where(eq(transferTable.id, id))
    if (!head) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.transferNotFound')
    const transferScope = scopeOf(actor)
    if (
      transferScope !== null &&
      !transferScope.includes(head.fromOutletId) &&
      !transferScope.includes(head.toOutletId)
    ) {
      throw new AppError('FORBIDDEN', 'Outlet is outside your assigned scope')
    }
    const linesRes = await tx.execute<{
      line_id: string
      sku_id: string
      uom_id: string
      uom_code: string
      qty_input: string
      qty_sent_base: string
      value_sent: string | number | null
      qty_received_base: string | null
    }>(sql`
      SELECT l.id AS line_id, l.sku_id, l.uom_id, u.code AS uom_code,
             l.qty_input::text AS qty_input, l.qty_sent_base::text AS qty_sent_base,
             l.value_sent, l.qty_received_base::text AS qty_received_base
      FROM transfer_line l
      JOIN uom u ON u.tenant_id = l.tenant_id AND u.id = l.uom_id
      WHERE l.tenant_id = ${actor.tenantId}::uuid AND l.transfer_id = ${id}::uuid
      ORDER BY l.line_no ASC, l.id ASC
    `)
    const names = await loadSkuNames(tx, actor.tenantId, linesRes.rows.map((l) => l.sku_id))
    return {
      ...head,
      lines: linesRes.rows.map((l) => ({
        lineId: l.line_id,
        skuId: l.sku_id,
        skuCode: names.get(l.sku_id)?.skuCode ?? '',
        productName: names.get(l.sku_id)?.productName ?? '',
        uomId: l.uom_id,
        uomCode: l.uom_code,
        qtyInput: normalizeQty(parseQty(l.qty_input)),
        qtySentBase: normalizeQty(parseQty(l.qty_sent_base)),
        valueSent: canViewCost && l.value_sent !== null ? Number(l.value_sent) : null,
        qtyReceivedBase: l.qty_received_base === null ? null : normalizeQty(parseQty(l.qty_received_base)),
      })),
    }
  })
}
