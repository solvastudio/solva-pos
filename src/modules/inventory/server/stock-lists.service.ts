import '@tanstack/react-start/server-only'
import { and, asc, desc, eq, sql } from 'drizzle-orm'
import { isUuid, normalizeQty, parseQty, subQty } from '~/lib/kernel'
import {
  requireActorPermission,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { AppError } from '~/server/error-classify'
import { withTenant } from '~/server/db'
import { assertOutletInScope, outletInScopeSql, scopeOf } from './outlet-scope'
import {
  stocktake as stocktakeTable,
  stocktakeLine as stocktakeLineTable,
  transfer as transferTable,
  transferLine as transferLineTable,
} from './schema'

/** Read-only data for admin page SCR-A06 (transfer list, stocktake, and stocktake line details). */

export interface TransferListRow {
  readonly id: string
  readonly docNo: string
  readonly status: string
  readonly fromOutletId: string
  readonly toOutletId: string
  readonly businessDate: string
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

export interface StocktakeListRow {
  readonly id: string
  readonly docNo: string
  readonly status: string
  readonly outletId: string
  readonly scope: string
  readonly businessDate: string
  readonly postedAt: string | null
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

export interface StocktakeLineView {
  readonly lineId: string
  readonly skuId: string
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
  readonly lines: readonly TransferLineView[]
}

/** Transfer details with its lines (for the receipt form). */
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
    const lines = await tx
      .select({
        lineId: transferLineTable.id,
        skuId: transferLineTable.skuId,
        qtySentBase: transferLineTable.qtySentBase,
        valueSent: transferLineTable.valueSent,
        qtyReceivedBase: transferLineTable.qtyReceivedBase,
      })
      .from(transferLineTable)
      .where(eq(transferLineTable.transferId, id))
      .orderBy(asc(transferLineTable.id))
    return {
      ...head,
      lines: lines.map((l) => ({
        lineId: l.lineId,
        skuId: l.skuId,
        qtySentBase: normalizeQty(parseQty(String(l.qtySentBase))),
        valueSent: canViewCost && l.valueSent !== null ? Number(l.valueSent) : null,
        qtyReceivedBase: l.qtyReceivedBase === null ? null : normalizeQty(parseQty(String(l.qtyReceivedBase))),
      })),
    }
  })
}
