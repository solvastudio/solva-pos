import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { cmpQty, normalizeQty, parseQty, proRate, toMoney, type Money, type Qty } from '~/lib/kernel'
import { CsvImportError, parseCsv } from '~/modules/catalog/public'
import { requireActorPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { uuidList, withTenant, type TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { ZERO_QTY } from '../domain/costing'
import { auditInventoryEvent, auditInventoryEvents } from './audit'
import { applyBorrowedCorrection } from './cost-correction.service'
import { loadSkuUnitsByCode } from './csv-sku-lookup'
import { outletBusinessDateNow } from './gr-context.repo'
import { applyPriceFills, type AppliedPriceFill, type PriceFill } from './ledger.service'
import { NO, YES, type CsvRowError } from './opening-csv.service'
import { assertOutletInScope, outletInScopeSql, scopeOf } from './outlet-scope'
import { loadSkuLabels } from './stock-doc-common'

/** Filling in missing cost prices (BR-HPP-019). */

export interface UnknownCostRow {
  readonly skuId: string
  readonly skuCode: string
  readonly productName: string
  readonly baseUomId: string
  readonly baseUomCode: string
  readonly outletId: string
  readonly outletName: string
  /** Current stock in the base unit. */
  readonly qty: string
  /** Units already used up without a cost. */
  readonly uncostedOutQty: string
}

export interface CostFillRow {
  readonly fillId: string
  readonly skuId: string
  readonly skuCode: string
  readonly productName: string
  readonly baseUomId: string
  readonly baseUomCode: string
  readonly outletName: string
  readonly filledAt: string
  /** Current price per base unit, after corrections. */
  readonly unitCost: number
}

export interface CostFillInput {
  readonly skuId: string
  readonly uomId: string
  readonly unitPrice: number | null
  readonly isFree: boolean
  readonly outletIds: readonly string[] | null
}

export interface CostFillCorrectionInput {
  readonly fillId: string
  readonly uomId: string
  readonly unitPrice: number | null
  readonly isFree: boolean
  readonly reason: string
}

export interface CostFillCsvResult {
  /** Number of (item, outlet) balances that received a price. */
  readonly filled: number
  readonly errors: readonly CsvRowError[]
}

function priceOf(input: { unitPrice: number | null; isFree: boolean }): Money {
  if (input.isFree) return toMoney(0)
  const price = input.unitPrice ?? 0
  // 0 means "unknown", so it cannot be saved as a price; use the free flag instead.
  if (price <= 0) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.costPriceRequired')
  return toMoney(price)
}

function scopeCondition(actor: IdentityAuthActor, column: ReturnType<typeof sql>) {
  const scope = scopeOf(actor)
  return scope === null ? sql`` : sql`AND ${outletInScopeSql(column, scope)}`
}

async function loadUnitFactor(tx: TenantTx, tenantId: string, skuId: string, uomId: string): Promise<Qty> {
  const res = await tx.execute<{ factor: string }>(sql`
    SELECT conversion_factor::text AS factor FROM sku_uom
    WHERE tenant_id = ${tenantId}::uuid AND sku_id = ${skuId}::uuid AND uom_id = ${uomId}::uuid
      AND deleted_at IS NULL`)
  if (!res.rows[0]) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.uomNotOfSku')
  return parseQty(res.rows[0].factor)
}

export async function listUnknownCosts(actor: IdentityAuthActor): Promise<UnknownCostRow[]> {
  requireActorPermission(actor, 'inventory.cost_adjust')
  return withTenant(actor.tenantId, async (tx) => {
    // shortcut: first 500 rows only, add paging when a tenant has more (the list shrinks as prices are filled).
    const res = await tx.execute<{
      sku_id: string
      sku_code: string
      product_name: string
      base_uom_id: string
      base_uom_code: string
      outlet_id: string
      outlet_name: string
      qty: string
      uncosted_out_qty: string
    }>(sql`
      SELECT b.sku_id, s.sku_code, p.name AS product_name, u.id AS base_uom_id, u.code AS base_uom_code,
             b.outlet_id, COALESCE(NULLIF(o.name, ''), o.code) AS outlet_name,
             b.qty::text AS qty, b.uncosted_out_qty::text AS uncosted_out_qty
      FROM stock_balance b
      JOIN sku s ON s.tenant_id = b.tenant_id AND s.id = b.sku_id
      JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
      JOIN uom u ON u.tenant_id = p.tenant_id AND u.id = p.base_uom_id
      JOIN outlet o ON o.tenant_id = b.tenant_id AND o.id = b.outlet_id
      WHERE b.tenant_id = ${actor.tenantId}::uuid AND b.cost_unknown
        AND (b.qty <> 0 OR b.uncosted_out_qty <> 0)
        ${scopeCondition(actor, sql`b.outlet_id`)}
      ORDER BY p.name, s.sku_code, o.code
      LIMIT 500`)
    return res.rows.map((r) => ({
      skuId: r.sku_id,
      skuCode: r.sku_code,
      productName: r.product_name,
      baseUomId: r.base_uom_id,
      baseUomCode: r.base_uom_code,
      outletId: r.outlet_id,
      outletName: r.outlet_name,
      qty: normalizeQty(parseQty(r.qty)),
      uncostedOutQty: normalizeQty(parseQty(r.uncosted_out_qty)),
    }))
  })
}

interface FillRow {
  readonly input: CostFillInput
  /** Item label already read by the caller (a CSV import reads all of them at once). */
  readonly label?: string
}

type FillResult = { readonly filled: number } | { readonly errorKey: string }

/** Keeps one statement below the PostgreSQL parameter limit. */
const FILL_CHUNK = 500

/**
 * Reads, for all rows at once, the unit factors and the outlets that still have an unknown cost, so the row loop
 * below does not query per row. Nothing here changes while the loop runs: the fills are applied after it.
 */
async function loadFillLookups(
  tx: TenantTx,
  actor: IdentityAuthActor,
  rows: readonly FillRow[],
): Promise<{ factors: Map<string, Qty>; emptyOutlets: Map<string, string[]> }> {
  const { tenantId } = actor
  const factors = new Map<string, Qty>()
  const emptyOutlets = new Map<string, string[]>()
  const skuIds = [...new Set(rows.map((r) => r.input.skuId))]
  if (skuIds.length === 0) return { factors, emptyOutlets }

  const factorRes = await tx.execute<{ sku_id: string; uom_id: string; factor: string }>(sql`
    SELECT sku_id, uom_id, conversion_factor::text AS factor FROM sku_uom
    WHERE tenant_id = ${tenantId}::uuid AND sku_id IN (${uuidList(skuIds)}) AND deleted_at IS NULL`)
  for (const r of factorRes.rows) factors.set(`${r.sku_id}:${r.uom_id}`, parseQty(r.factor))

  const emptyRes = await tx.execute<{ sku_id: string; outlet_id: string }>(sql`
    SELECT sku_id, outlet_id FROM stock_balance
    WHERE tenant_id = ${tenantId}::uuid AND sku_id IN (${uuidList(skuIds)}) AND cost_unknown
      AND (qty <> 0 OR uncosted_out_qty <> 0)
      ${scopeCondition(actor, sql`outlet_id`)}
    ORDER BY outlet_id`)
  for (const r of emptyRes.rows) {
    const list = emptyOutlets.get(r.sku_id)
    if (list) list.push(r.outlet_id)
    else emptyOutlets.set(r.sku_id, [r.outlet_id])
  }
  return { factors, emptyOutlets }
}

/**
 * Fills the unknown costs of every row in one transaction. A row that cannot be filled is reported in its result
 * and does not block the others.
 */
async function fillCostRows(actor: IdentityAuthActor, rows: readonly FillRow[]): Promise<FillResult[]> {
  const { tenantId } = actor
  return withTenant(tenantId, async (tx) => {
    const results: FillResult[] = []
    const nowIso = new Date().toISOString()
    const businessDates = new Map<string, string>()
    const claimed = new Set<string>()
    const planned: { row: number; input: CostFillInput; label?: string; price: Money; fill: PriceFill }[] = []

    const { factors, emptyOutlets } = await loadFillLookups(tx, actor, rows)

    for (const [row, { input, label }] of rows.entries()) {
      try {
        const price = priceOf(input)
        const factor = factors.get(`${input.skuId}:${input.uomId}`.toLowerCase())
        if (factor === undefined) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.uomNotOfSku')
        // An earlier row of the same item already takes its outlets.
        const outletIds = (emptyOutlets.get(input.skuId.toLowerCase()) ?? [])
          .filter((id) => input.outletIds === null || input.outletIds.includes(id))
          .filter((id) => !claimed.has(`${id}:${input.skuId}`))
        if (outletIds.length === 0) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.costNothingToFill')

        const fills: PriceFill[] = []
        for (const outletId of outletIds) {
          let businessDate = businessDates.get(outletId)
          if (businessDate === undefined) {
            businessDate = await outletBusinessDateNow(tx, tenantId, outletId, nowIso)
            businessDates.set(outletId, businessDate)
          }
          fills.push({ outletId, skuId: input.skuId, priceValue: price, priceQty: factor, occurredAt: nowIso, businessDate })
        }
        for (const fill of fills) {
          claimed.add(`${fill.outletId}:${fill.skuId}`)
          planned.push({ row, input, label, price, fill })
        }
        results[row] = { filled: 0 }
      } catch (err) {
        if (!(err instanceof AppError) || !err.message.startsWith('admin.')) throw err
        results[row] = { errorKey: err.message }
      }
    }

    // One sorted pass over all chunks keeps the lock order the same as every other stock write.
    planned.sort((a, b) => a.fill.outletId.localeCompare(b.fill.outletId) || a.fill.skuId.localeCompare(b.fill.skuId))
    const planByFill = new Map(planned.map((p) => [p.fill, p]))
    const applied: AppliedPriceFill[] = []
    for (let i = 0; i < planned.length; i += FILL_CHUNK) {
      const fills = planned.slice(i, i + FILL_CHUNK).map((p) => p.fill)
      applied.push(...(await applyPriceFills(tx, { tenantId, actorId: actor.appUserId, processedAt: nowIso }, fills)))
    }
    for (const a of applied) {
      const row = planByFill.get(a.fill)!.row
      results[row] = { filled: (results[row] as { filled: number }).filled + 1 }
    }

    // Audit entries go last, after every ledger lock is taken.
    const missing = applied.filter((a) => planByFill.get(a.fill)!.label === undefined).map((a) => a.fill.skuId)
    const labels = missing.length > 0 ? await loadSkuLabels(tx, tenantId, [...new Set(missing)]) : new Map<string, string>()
    await auditInventoryEvents(
      tx,
      applied.map((a) => {
        const { input, label, price } = planByFill.get(a.fill)!
        return {
          action: 'cost_fill.posted' as const,
          entityType: 'cost_backfill',
          entityId: a.backfillId,
          entityLabel: label ?? labels.get(input.skuId) ?? input.skuId,
          outletId: a.fill.outletId,
          actorUserId: actor.appUserId,
          afterData: {
            sku_id: input.skuId,
            uom_id: input.uomId,
            unit_price: price,
            is_free: input.isFree,
            stock_value: a.stockValue,
            cogs: a.cogs,
          },
        }
      }),
    )
    return results
  })
}

/** Applies one price to every chosen outlet where the cost of this item is still unknown. */
export async function fillCost(actor: IdentityAuthActor, input: CostFillInput): Promise<{ filled: number }> {
  requireActorPermission(actor, 'inventory.cost_adjust')
  for (const outletId of input.outletIds ?? []) assertOutletInScope(scopeOf(actor), outletId)
  const [result] = await fillCostRows(actor, [{ input }])
  if ('errorKey' in result!) throw new AppError('VALIDATION_FAILED', result.errorKey)
  return result!
}

export async function listCostFills(actor: IdentityAuthActor): Promise<CostFillRow[]> {
  requireActorPermission(actor, 'inventory.cost_adjust')
  return withTenant(actor.tenantId, async (tx) => {
    const res = await tx.execute<{
      fill_id: string
      sku_id: string
      sku_code: string
      product_name: string
      base_uom_id: string
      base_uom_code: string
      outlet_name: string
      processed_at: string | Date
      qty: string
      value: string
    }>(sql`
      SELECT f.id AS fill_id, f.sku_id, s.sku_code, p.name AS product_name, u.id AS base_uom_id, u.code AS base_uom_code,
             COALESCE(NULLIF(o.name, ''), o.code) AS outlet_name, f.processed_at, t.qty::text AS qty,
             t.value::text AS value
      FROM cost_backfill f
      JOIN LATERAL (
        SELECT sum(c.borrowed_qty_stock + c.borrowed_qty_gone) AS qty, sum(c.borrowed_value) AS value
        FROM cost_backfill c
        WHERE c.tenant_id = f.tenant_id AND c.price_line_id = f.id
      ) t ON true
      JOIN sku s ON s.tenant_id = f.tenant_id AND s.id = f.sku_id
      JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
      JOIN uom u ON u.tenant_id = p.tenant_id AND u.id = p.base_uom_id
      JOIN outlet o ON o.tenant_id = f.tenant_id AND o.id = f.outlet_id
      WHERE f.tenant_id = ${actor.tenantId}::uuid AND f.source_type = 'COST_FILL' AND f.price_line_id = f.id
        ${scopeCondition(actor, sql`f.outlet_id`)}
      ORDER BY f.processed_at DESC, f.id DESC
      -- shortcut: only these can be corrected; add search or paging when a tenant fills more than 500.
      LIMIT 500`)
    return res.rows.map((r) => {
      const qty = parseQty(r.qty)
      return {
        fillId: r.fill_id,
        skuId: r.sku_id,
        skuCode: r.sku_code,
        productName: r.product_name,
        baseUomId: r.base_uom_id,
        baseUomCode: r.base_uom_code,
        outletName: r.outlet_name,
        filledAt: new Date(r.processed_at).toISOString(),
        unitCost: cmpQty(qty, ZERO_QTY) > 0 ? proRate(toMoney(Number(r.value)), parseQty('1'), qty) : 0,
      }
    })
  })
}

/** Fixes a mistyped price: the units that received it are re-priced (BR-HPP-017). */
export async function correctCostFill(
  actor: IdentityAuthActor,
  input: CostFillCorrectionInput,
): Promise<{ changed: boolean }> {
  requireActorPermission(actor, 'inventory.cost_adjust')
  const price = priceOf(input)
  const { tenantId } = actor

  return withTenant(tenantId, async (tx) => {
    const res = await tx.execute<{ outlet_id: string; sku_id: string; bal_seq: string }>(sql`
      SELECT f.outlet_id, f.sku_id, m.bal_seq::text AS bal_seq
      FROM cost_backfill f
      JOIN stock_movement m ON m.tenant_id = f.tenant_id AND m.source_type = 'COST_BACKFILL' AND m.source_id = f.id
      WHERE f.tenant_id = ${tenantId}::uuid AND f.id = ${input.fillId}::uuid
        AND f.source_type = 'COST_FILL' AND f.price_line_id = f.id`)
    const fill = res.rows[0]
    if (!fill) throw new AppError('VALIDATION_FAILED', 'admin.stock.err.docNotFound')
    assertOutletInScope(scopeOf(actor), fill.outlet_id)

    const factor = await loadUnitFactor(tx, tenantId, fill.sku_id, input.uomId)
    const nowIso = new Date().toISOString()
    const corrected = await applyBorrowedCorrection(
      tx,
      { tenantId, actorId: actor.appUserId, processedAt: nowIso },
      {
        outletId: fill.outlet_id,
        skuId: fill.sku_id,
        priceLineId: input.fillId,
        newPriceValue: price,
        newPriceQty: factor,
        anchorBalSeq: Number(fill.bal_seq),
        ownQty: ZERO_QTY,
        excludeSourceIds: [],
        sourceType: 'COST_FILL',
        sourceId: null,
        occurredAt: nowIso,
        businessDate: await outletBusinessDateNow(tx, tenantId, fill.outlet_id, nowIso),
      },
    )
    if (!corrected) return { changed: false }
    const label = (await loadSkuLabels(tx, tenantId, [fill.sku_id])).get(fill.sku_id) ?? fill.sku_id
    await auditInventoryEvent(tx, {
      action: 'cost_fill.corrected',
      entityType: 'cost_backfill',
      entityId: input.fillId,
      entityLabel: label,
      outletId: fill.outlet_id,
      actorUserId: actor.appUserId,
      reasonText: input.reason,
      afterData: { uom_id: input.uomId, unit_price: price, is_free: input.isFree, value_diff: corrected.diff },
    })
    return { changed: true }
  })
}

const CSV_ALIASES = {
  sku: 'sku',
  sku_code: 'sku',
  kode_sku: 'sku',
  unit: 'unit',
  satuan: 'unit',
  unit_price: 'price',
  harga_modal: 'price',
  free: 'free',
  gratis: 'free',
} as const

const PRICE_RE = /^\d{1,12}$/

/**
 * One price per row, applied to every outlet where that item has no cost. All good rows are saved together;
 * bad rows are reported and do not block them.
 */
export async function importCostFillCsv(actor: IdentityAuthActor, input: { csv: string }): Promise<CostFillCsvResult> {
  requireActorPermission(actor, 'inventory.cost_adjust')
  let parsed
  try {
    parsed = parseCsv(input.csv, { aliases: CSV_ALIASES, requiredColumns: ['sku'], maxRows: 500 })
  } catch (err) {
    if (err instanceof CsvImportError) {
      if (err.code === 'INVALID_ENCODING') throw new AppError('VALIDATION_FAILED', 'admin.import.notUtf8', { params: err.params })
      throw new AppError('VALIDATION_FAILED', 'admin.stock.csv.fileInvalid', { params: { detail: err.message } })
    }
    throw err
  }

  const { find, labels } = await withTenant(actor.tenantId, async (tx) => {
    const find = await loadSkuUnitsByCode(
      tx,
      actor.tenantId,
      parsed.rows.map((r) => r.cells.sku ?? ''),
    )
    const skuIds = parsed.rows.flatMap((r) => {
      const unit = find(r.cells.sku ?? '', r.cells.unit ?? '')
      return typeof unit === 'string' ? [] : [unit.skuId]
    })
    return { find, labels: await loadSkuLabels(tx, actor.tenantId, [...new Set(skuIds)]) }
  })
  const errors: CsvRowError[] = []
  const fillRows: (FillRow & { readonly rowNumber: number })[] = []
  for (const { rowNumber, cells } of parsed.rows) {
    const unit = find(cells.sku ?? '', cells.unit ?? '')
    const price = cells.price ?? ''
    const free = (cells.free ?? '').toLowerCase()
    const isFree = YES.includes(free)
    if (unit === 'SKU_UNKNOWN' || unit === 'UNIT_UNKNOWN') {
      errors.push({
        row: rowNumber,
        key: unit === 'SKU_UNKNOWN' ? 'admin.stock.csv.skuUnknown' : 'admin.stock.csv.unitUnknown',
      })
      continue
    }
    if (!isFree && !NO.includes(free)) {
      errors.push({ row: rowNumber, key: 'admin.stock.csv.freeInvalid' })
      continue
    }
    // A template row left blank is skipped, not an error.
    if (price === '' && !isFree) continue
    if (price !== '' && !PRICE_RE.test(price)) {
      errors.push({ row: rowNumber, key: 'admin.stock.csv.priceInvalid' })
      continue
    }
    fillRows.push({
      rowNumber,
      input: { ...unit, unitPrice: price === '' ? null : Number(price), isFree, outletIds: null },
      label: labels.get(unit.skuId),
    })
  }

  let filled = 0
  for (const [i, result] of (await fillCostRows(actor, fillRows)).entries()) {
    if ('errorKey' in result) errors.push({ row: fillRows[i]!.rowNumber, key: result.errorKey })
    else filled += result.filled
  }
  errors.sort((a, b) => a.row - b.row)
  return { filled, errors }
}
