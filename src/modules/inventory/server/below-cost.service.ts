import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { parseQty, proRate, toMoney, type Money } from '~/lib/kernel'
import { selectTaxRate } from '~/lib/sales-calc'
import { resolveEffectiveTax, toCategoryTaxMap } from '~/modules/catalog/shared'
import { getTaxRateHistory, requireActorPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { withTenant } from '~/server/db'
import { netOfTax } from '../domain/net-price'
import { outletBusinessDateNow } from './gr-context.repo'
import { outletInScopeSql, scopeOf } from './outlet-scope'

export interface BelowCostRow {
  readonly skuId: string
  readonly skuCode: string
  readonly productName: string
  readonly outletId: string
  readonly outletName: string
  readonly uomId: string
  readonly uomCode: string
  /** Selling price of one unit, without tax. */
  readonly netPrice: number
  /** Average cost of one unit. */
  readonly cost: number
}

/** Items whose selling price is below their cost (BR-HPP-021). Information only; selling is never blocked. */
/** Tax code inside an inclusive price: the outlet's single tax, or the effective code of the item under PPN + PB1. */
function inclusiveTaxCode(
  r: {
    tax_profile: 'NONE' | 'PPN' | 'PB1' | 'PPN_PB1'
    taxable: boolean
    product_tax_code: 'PPN' | 'PB1' | null
    category_id: string
  },
  catMap: ReturnType<typeof toCategoryTaxMap>,
): 'PPN' | 'PB1' | null {
  if (r.tax_profile === 'PPN_PB1') {
    const eff = resolveEffectiveTax(
      { taxable: r.taxable, taxCode: r.product_tax_code, categoryId: r.category_id },
      catMap,
    )
    return eff === 'PPN' || eff === 'PB1' ? eff : null
  }
  return r.taxable && (r.tax_profile === 'PPN' || r.tax_profile === 'PB1') ? r.tax_profile : null
}

export async function listBelowCost(actor: IdentityAuthActor): Promise<BelowCostRow[]> {
  requireActorPermission(actor, 'inventory.view_cost')
  const scope = scopeOf(actor)
  const scopeCondition = scope === null ? sql`` : sql`AND ${outletInScopeSql(sql`b.outlet_id`, scope)}`

  return withTenant(actor.tenantId, async (tx) => {
    const res = await tx.execute<{
      sku_id: string
      sku_code: string
      product_name: string
      taxable: boolean
      product_tax_code: 'PPN' | 'PB1' | null
      category_id: string
      outlet_id: string
      outlet_name: string
      price_tax_mode: string
      tax_profile: 'NONE' | 'PPN' | 'PB1' | 'PPN_PB1'
      uom_id: string
      uom_code: string
      factor: string
      qty: string
      inventory_value: string
      price: string
    }>(sql`
      SELECT b.sku_id, s.sku_code, p.name AS product_name, p.taxable,
             p.tax_code AS product_tax_code, p.category_id,
             b.outlet_id, COALESCE(NULLIF(o.name, ''), o.code) AS outlet_name, o.price_tax_mode, o.tax_profile,
             u.id AS uom_id, u.code AS uom_code, su.conversion_factor::text AS factor,
             b.qty::text AS qty, b.inventory_value::text AS inventory_value, pr.price::text AS price
      FROM stock_balance b
      JOIN sku s ON s.tenant_id = b.tenant_id AND s.id = b.sku_id AND s.deleted_at IS NULL AND s.is_active
      JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
        AND p.deleted_at IS NULL AND p.is_active AND NOT p.is_open_price
      JOIN outlet o ON o.tenant_id = b.tenant_id AND o.id = b.outlet_id
      JOIN sku_uom su ON su.tenant_id = b.tenant_id AND su.sku_id = b.sku_id AND su.deleted_at IS NULL
      JOIN uom u ON u.tenant_id = su.tenant_id AND u.id = su.uom_id
      JOIN LATERAL (
        SELECT pe.price FROM price_entry pe
        WHERE pe.tenant_id = b.tenant_id AND pe.sku_id = b.sku_id AND pe.uom_id = su.uom_id
          AND pe.deleted_at IS NULL AND (pe.outlet_id = b.outlet_id OR pe.outlet_id IS NULL)
        ORDER BY pe.outlet_id NULLS LAST
        LIMIT 1
      ) pr ON true
      WHERE b.tenant_id = ${actor.tenantId}::uuid
        AND NOT b.cost_unknown AND b.qty > 0 AND b.inventory_value > 0
        ${scopeCondition}
      ORDER BY p.name, s.sku_code, o.code, su.conversion_factor`)

    const nowIso = new Date().toISOString()
    const taxByOutletCode = new Map<string, string | null>()
    const rateFor = async (outletId: string, taxCode: 'PPN' | 'PB1') => {
      const key = `${outletId}:${taxCode}`
      if (!taxByOutletCode.has(key)) {
        const history = await getTaxRateHistory(tx, outletId)
        const today = await outletBusinessDateNow(tx, actor.tenantId, outletId, nowIso)
        taxByOutletCode.set(key, selectTaxRate(history, taxCode, outletId, today)?.rate ?? null)
      }
      return taxByOutletCode.get(key)!
    }

    const hasDualTax = res.rows.some((r) => r.tax_profile === 'PPN_PB1' && r.price_tax_mode === 'INCLUSIVE')
    const catMap = hasDualTax
      ? toCategoryTaxMap(
          (
            await tx.execute<{ id: string; parent_id: string | null; tax_code: string | null }>(sql`
              SELECT id, parent_id, tax_code FROM category WHERE tenant_id = ${actor.tenantId}::uuid AND deleted_at IS NULL
            `)
          ).rows.map((c) => ({
            id: c.id,
            parentId: c.parent_id,
            taxCode: c.tax_code as 'PPN' | 'PB1' | 'EXEMPT' | null,
          })),
        )
      : new Map()

    // shortcut: filtered in memory and capped at 500 rows; the query takes about 60 ms at 10.000 balances, so move the
    // filter into SQL only if a tenant grows far beyond that.
    const out: BelowCostRow[] = []
    for (const r of res.rows) {
      let netPrice: Money = toMoney(Number(r.price))
      if (r.price_tax_mode === 'INCLUSIVE' && r.tax_profile !== 'NONE') {
        const code = inclusiveTaxCode(r, catMap)
        if (code) {
          const rate = await rateFor(r.outlet_id, code)
          if (rate !== null) netPrice = netOfTax(netPrice, rate)
        }
      }
      const cost = proRate(toMoney(Number(r.inventory_value)), parseQty(r.factor), parseQty(r.qty))
      if (netPrice >= cost) continue
      out.push({
        skuId: r.sku_id,
        skuCode: r.sku_code,
        productName: r.product_name,
        outletId: r.outlet_id,
        outletName: r.outlet_name,
        uomId: r.uom_id,
        uomCode: r.uom_code,
        netPrice,
        cost,
      })
      if (out.length >= 500) break
    }
    return out
  })
}
