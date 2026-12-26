import '@tanstack/react-start/server-only'
import { and, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm'
import { STOCK_DOC_PAGE_SIZE, type StockDocListQuery } from '~/lib/contracts/inventory'
import { lineSkuMatch, searchPattern, type PagedRows } from './stock-doc-list'
import { resolveDocDateWindow } from './stock-doc-window'
import { selectTaxRate } from '~/lib/sales-calc'
import { getTaxRateHistory, requireActorAnyPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { AppError } from '~/server/error-classify'
import { withTenant } from '~/server/db'
import { nowIsoFrom } from '~/server/service-deps'
import { loadOutletIsPkp, outletCalendarDateNow } from './gr-context.repo'
import { assertOutletInScope, scopeOf } from './outlet-scope'
import { goodsReceipt as grTable } from './schema'
import { type GrDetail, type GrListRow } from './gr.types'
import { loadLines, loadCharges, loadLineLabels } from './gr-shared'

/** Reads a single GR document with lines and charges; masks cost totals when `inventory.view_cost` is absent. */
export async function getGr(actor: IdentityAuthActor, id: string): Promise<GrDetail> {
  requireActorAnyPermission(actor, ['inventory.manage', 'inventory.cost_adjust'])
  const scope = scopeOf(actor)
  const canViewCost = actor.permissions.has('inventory.view_cost')
  return withTenant(actor.tenantId, async (tx) => {
    const rows = await tx
      .select()
      .from(grTable)
      .where(and(eq(grTable.tenantId, actor.tenantId), eq(grTable.id, id)))
    const head = rows[0]
    if (!head) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.docNotFound')
    assertOutletInScope(scope, head.outletId)

    const [charges, lines, labels] = await Promise.all([
      loadCharges(tx, actor.tenantId, id),
      loadLines(tx, actor.tenantId, id),
      loadLineLabels(tx, actor.tenantId, id),
    ])
    const allocMode = head.allocMode as 'AUTO' | 'MANUAL'
    const keepManualAllocs = canViewCost || allocMode === 'MANUAL'

    return {
      id: head.id,
      docNo: head.docNo,
      kind: head.kind,
      status: head.status as GrDetail['status'],
      cancelReason: head.cancelReason,
      outletId: head.outletId,
      businessDate: head.businessDate,
      supplierId: head.supplierId,
      supplierRef: head.supplierRef,
      noInvoiceReason: head.noInvoiceReason,
      supplierInvoiceDate: head.supplierInvoiceDate,
      note: head.note,
      isPkp: head.isPkp,
      supplierIsPkp: head.supplierIsPkp,
      pricesIncludePpn: head.pricesIncludePpn,
      docDiscountType: (head.docDiscountType as 'PERCENT' | 'NOMINAL' | null) ?? null,
      docDiscountPct: head.docDiscountPct,
      docDiscountInput: head.docDiscountInput,
      docDiscountAmount: head.docDiscountAmount,
      grossTotal: head.grossTotal,
      lineDiscountTotal: head.lineDiscountTotal,
      chargesTotal: head.chargesTotal,
      ppnAmount: head.ppnAmount,
      invoiceTotal: head.invoiceTotal,
      allocMode,
      totalValue: canViewCost ? head.totalValue : null,
      charges,
      lines: lines.map((l) => ({
        id: l.id,
        lineNo: l.lineNo,
        skuId: l.skuId,
        skuCode: labels.get(l.id)?.skuCode ?? '',
        productName: labels.get(l.id)?.productName ?? '',
        uomId: l.uomId,
        uomCode: labels.get(l.id)?.uomCode ?? '',
        qty: l.qty,
        qtyBonus: l.qtyBonus,
        conversionFactor: l.conversionFactor,
        qtyBase: l.qtyBase,
        qtyBonusBase: l.qtyBonusBase,
        unitCost: l.unitCost,
        lineValueInput: l.lineValueInput,
        lineValue: l.lineValue,
        discountType: l.discountType,
        discountPct: l.discountPct,
        discountInput: l.discountInput,
        lineDiscount: l.lineDiscount,
        lineNet: l.lineNet,
        taxable: l.taxable,
        docDiscountAllocInput: keepManualAllocs ? l.docDiscountAllocInput : null,
        docDiscountAlloc: keepManualAllocs ? l.docDiscountAlloc : null,
        chargeAlloc: keepManualAllocs ? l.chargeAlloc : null,
        ppnAlloc: canViewCost ? l.ppnAlloc : null,
        costValue: canViewCost ? l.costValue : null,
      })),
    }
  })
}

export async function listGr(actor: IdentityAuthActor, filter?: { outletId?: string }): Promise<GrListRow[]> {
  requireActorAnyPermission(actor, ['inventory.manage', 'inventory.cost_adjust'])
  const scope = scopeOf(actor)
  if (filter?.outletId) {
    assertOutletInScope(scope, filter.outletId)
  }
  if (scope !== null && scope.length === 0) {
    return []
  }
  const canViewCost = actor.permissions.has('inventory.view_cost')
  return withTenant(actor.tenantId, async (tx) => {
    const rows = await tx
      .select({
        id: grTable.id,
        docNo: grTable.docNo,
        kind: grTable.kind,
        status: grTable.status,
        outletId: grTable.outletId,
        businessDate: grTable.businessDate,
        supplierId: grTable.supplierId,
        supplierRef: grTable.supplierRef,
        noInvoiceReason: grTable.noInvoiceReason,
        invoiceTotal: grTable.invoiceTotal,
        totalValue: grTable.totalValue,
      })
      .from(grTable)
      .where(
        and(
          eq(grTable.tenantId, actor.tenantId),
          filter?.outletId ? eq(grTable.outletId, filter.outletId) : sql`true`,
          scope === null ? sql`true` : inArray(grTable.outletId, [...scope]),
        ),
      )
      .orderBy(desc(grTable.businessDate), desc(grTable.docNo))
    return rows.map((r) => ({
      ...r,
      totalValue: canViewCost ? r.totalValue : null,
    }))
  })
}

export async function listGrPage(
  actor: IdentityAuthActor,
  query: StockDocListQuery,
  deps?: { nowIso?: () => string },
): Promise<PagedRows<GrListRow>> {
  requireActorAnyPermission(actor, ['inventory.manage', 'inventory.cost_adjust'])
  const scope = scopeOf(actor)
  if (query.outletId) assertOutletInScope(scope, query.outletId)
  if (scope !== null && scope.length === 0) return { rows: [], total: 0 }
  const canViewCost = actor.permissions.has('inventory.view_cost')
  const pattern = searchPattern(query.q)
  const page = query.page ?? 1
  return withTenant(actor.tenantId, async (tx) => {
    const listWindow = await resolveDocDateWindow(tx, actor.tenantId, scope, query, nowIsoFrom(deps))
    const rows = await tx
      .select({
        id: grTable.id,
        docNo: grTable.docNo,
        kind: grTable.kind,
        status: grTable.status,
        outletId: grTable.outletId,
        businessDate: grTable.businessDate,
        supplierId: grTable.supplierId,
        supplierRef: grTable.supplierRef,
        noInvoiceReason: grTable.noInvoiceReason,
        invoiceTotal: grTable.invoiceTotal,
        totalValue: grTable.totalValue,
        total: sql<number>`count(*) OVER ()`.mapWith(Number),
      })
      .from(grTable)
      .where(
        and(
          eq(grTable.tenantId, actor.tenantId),
          scope === null ? sql`true` : inArray(grTable.outletId, [...scope]),
          query.outletId ? eq(grTable.outletId, query.outletId) : sql`true`,
          query.status ? eq(grTable.status, query.status) : sql`true`,
          query.supplierId ? eq(grTable.supplierId, query.supplierId) : sql`true`,
          gte(grTable.businessDate, listWindow.dateFrom),
          lte(grTable.businessDate, listWindow.dateTo),
          pattern
            ? or(
                sql`${grTable.docNo} ILIKE ${pattern} ESCAPE '\\'`,
                sql`${grTable.supplierRef} ILIKE ${pattern} ESCAPE '\\'`,
                lineSkuMatch('goods_receipt_line', 'goods_receipt_id', sql`${grTable.id}`, sql`${grTable.tenantId}`, pattern),
              )
            : sql`true`,
        ),
      )
      .orderBy(desc(grTable.businessDate), desc(grTable.docNo), desc(grTable.id))
      .limit(STOCK_DOC_PAGE_SIZE)
      .offset((page - 1) * STOCK_DOC_PAGE_SIZE)
    return {
      rows: rows.map(({ total: _total, ...r }) => ({ ...r, totalValue: canViewCost ? r.totalValue : null })),
      total: rows[0]?.total ?? 0,
      window: listWindow,
    }
  })
}

/** Form context for an outlet: PKP status, outlet calendar date, and the PPN rate for the suggestion (BR-STK-036/049/051). */
export async function getGrOutletContext(
  actor: IdentityAuthActor,
  outletId: string,
): Promise<{ isPkp: boolean; today: string; ppnRate: string | null }> {
  requireActorAnyPermission(actor, ['inventory.manage', 'inventory.cost_adjust'])
  assertOutletInScope(scopeOf(actor), outletId)
  return withTenant(actor.tenantId, async (tx) => {
    const today = await outletCalendarDateNow(tx, actor.tenantId, outletId, new Date().toISOString())
    const history = await getTaxRateHistory(tx, outletId)
    return {
      isPkp: await loadOutletIsPkp(tx, actor.tenantId, outletId),
      today,
      ppnRate: selectTaxRate(history, 'PPN', outletId, today)?.rate ?? null,
    }
  })
}
