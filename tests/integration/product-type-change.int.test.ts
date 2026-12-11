import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { parseQty, toMoney } from '~/lib/kernel'
import { createTenant } from '~/modules/identity/public'
import {
  createCategory,
  createModifier,
  createModifierGroup,
  createProduct,
  getSkuProductTypes,
  linkModifierGroupProduct,
  saveRecipe,
  updateProduct,
} from '~/modules/catalog/public'
import {
  applyMovements,
  applySaleStock,
  enableOutletTracking,
  listSuppliers,
  saveGrDraft,
  saveTransferDraft,
  sendTransfer,
} from '~/modules/inventory/public'
import { processPush } from '~/modules/sync/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant, withTenantReadOnly } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { newTestId, setupFnbTenant } from './helpers/fnb'
import { enableOutletInventory } from './helpers/inventory'
import { masterTx } from './helpers/master'
import { uniqueSlug } from './helpers/tenants'

describe('integration: product type change rules (BR-CAT-042, BR-CAT-047)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('locks product types for more SKUs than one query can take (large CSV import)', async () => {
    const tenantId = newTestId()
    const skuIds = Array.from({ length: 70_000 }, () => newTestId())
    const found = await withTenant(tenantId, (tx) =>
      getSkuProductTypes(tx, tenantId, skuIds, { lock: 'update' }),
    )
    expect(found.size).toBe(0)
  })

  it('allows RETAIL -> MENU_FNB when clear, sets isSellable=true, keeps trackStock, and records audit', async () => {
    const f = await setupFnbTenant('ptc-ok')
    const prodRes = await createProduct(f.catalogActor, {
      categoryId: f.categoryId,
      code: 'RET1',
      name: 'Teh Kemasan',
      productType: 'RETAIL',
      baseUomId: f.pcsUomId,
      trackStock: false,
      taxable: true,
    })

    // Mark is_sellable = false first so transition to MENU_FNB verifies K-09 sets is_sellable = true.
    await masterTx(f.tenantId, async (c, v) => {
      await c.query(`UPDATE product SET is_sellable = false, version = $2 WHERE id = $1`, [
        prodRes.product.id,
        v,
      ])
    })

    const updated = await updateProduct(f.catalogActor, {
      id: prodRes.product.id,
      productType: 'MENU_FNB',
    })
    expect(updated.productType).toBe('MENU_FNB')
    expect(updated.trackStock).toBe(false)

    const dbRow = await withTenantReadOnly(f.tenantId, async (tx) => {
      const r = await tx.execute<{ is_sellable: boolean; track_stock: boolean }>(
        sql`SELECT is_sellable, track_stock FROM product WHERE tenant_id = ${f.tenantId}::uuid AND id = ${prodRes.product.id}::uuid`,
      )
      const aud = await tx.execute<{ action: string; after_data: { productType?: string } | null }>(
        sql`SELECT action, after_data FROM audit_log WHERE tenant_id = ${f.tenantId}::uuid AND entity_id = ${prodRes.product.id}::uuid AND action = 'product.updated' ORDER BY chain_seq DESC LIMIT 1`,
      )
      return { row: r.rows[0]!, audit: aud.rows[0] }
    })
    expect(dbRow.row.is_sellable).toBe(true)
    expect(dbRow.row.track_stock).toBe(false)
    expect(dbRow.audit?.after_data?.productType).toBe('MENU_FNB')
  })

  it('rejects both RETAIL -> MENU_FNB and MENU_FNB -> RETAIL when openBills hold an active item (K-02)', async () => {
    const f = await setupFnbTenant('ptc-bill')
    const prodRetail = await createProduct(f.catalogActor, {
      categoryId: f.categoryId,
      code: 'RET-BILL',
      name: 'Air Mineral',
      productType: 'RETAIL',
      baseUomId: f.pcsUomId,
      trackStock: true,
    })
    const retailSku = prodRetail.skus[0]!

    const billId = newTestId()
    const ts = '2026-11-25T10:00:00.000Z'
    const pushRes = await processPush(
      f.cashierDev,
      {
        sent_at_device: ts,
        clock_offset_ms: 0,
        commands: [
          {
            id: newTestId(),
            type: 'AppendBillEvents',
            schema_version: 2,
            device_seq: 1,
            depends_on: [],
            created_at_device: ts,
            payload: {
              bill_id: billId,
              events: [
                {
                  id: newTestId(),
                  bill_id: billId,
                  bill_seq: 1,
                  device_id: f.cashierDev.deviceId,
                  register_id: f.cashierDev.registerId,
                  device_seq: 1,
                  staff_id: f.appUserId,
                  event_type: 'BILL_OPENED',
                  payload: { table_id: f.tableA1Id, bill_ref: 'M1-0001' },
                  created_at_device: ts,
                  clock_offset_ms: 0,
                  occurred_at: ts,
                  business_date: '2026-11-25',
                  schema_version: 2,
                  app_version: 'v1.6.0',
                },
                {
                  id: newTestId(),
                  bill_id: billId,
                  bill_seq: 2,
                  device_id: f.cashierDev.deviceId,
                  register_id: f.cashierDev.registerId,
                  device_seq: 2,
                  staff_id: f.appUserId,
                  event_type: 'ITEM_ADDED',
                  payload: {
                    item_id: newTestId(),
                    line_no: 1,
                    sku_id: f.menuSkuId,
                    uom_id: f.pcsUomId,
                    sku_code: 'MENU-1',
                    item_name: 'Nasi Goreng',
                    uom_code: 'pcs',
                    qty: '1',
                    conversion_factor: '1',
                    unit_price: 35000,
                    price_source: 'TENANT_DEFAULT',
                    is_open_price: false,
                    taxable: true,
                    product_type: 'MENU_FNB',
                    track_stock: false,
                    modifiers: [],
                  },
                  created_at_device: ts,
                  clock_offset_ms: 0,
                  occurred_at: ts,
                  business_date: '2026-11-25',
                  schema_version: 2,
                  app_version: 'v1.6.0',
                },
                {
                  id: newTestId(),
                  bill_id: billId,
                  bill_seq: 3,
                  device_id: f.cashierDev.deviceId,
                  register_id: f.cashierDev.registerId,
                  device_seq: 3,
                  staff_id: f.appUserId,
                  event_type: 'ITEM_ADDED',
                  payload: {
                    item_id: newTestId(),
                    line_no: 2,
                    sku_id: retailSku.id,
                    uom_id: f.pcsUomId,
                    sku_code: retailSku.skuCode,
                    item_name: 'Air Mineral',
                    uom_code: 'pcs',
                    qty: '1',
                    conversion_factor: '1',
                    unit_price: 8000,
                    price_source: 'TENANT_DEFAULT',
                    is_open_price: false,
                    taxable: true,
                    product_type: 'RETAIL',
                    track_stock: true,
                    modifiers: [],
                  },
                  created_at_device: ts,
                  clock_offset_ms: 0,
                  occurred_at: ts,
                  business_date: '2026-11-25',
                  schema_version: 2,
                  app_version: 'v1.6.0',
                },
              ],
            },
          },
        ],
      },
      { schemaVersion: 2, appVersion: 'v1.6.0', syncProtocol: 1, requestRef: 'ptc-bill' },
    )
    expect(pushRes.results[0]?.outcome).toBe('ACK')

    await expect(
      updateProduct(f.catalogActor, { id: prodRetail.product.id, productType: 'MENU_FNB' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.catalog.typeChange.openBills',
    })

    await expect(
      updateProduct(f.catalogActor, { id: f.menuProductId, productType: 'RETAIL' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.catalog.typeChange.openBills',
    })
  })

  it('V-53: rejects RETAIL -> MENU_FNB with stockNotZero showing all non-zero outlets and prioritizes openBills first (K-03)', async () => {
    const f = await setupFnbTenant('ptc-v53')
    await enableOutletInventory(f.tenantId, f.outletA, '2026-11-01T00:00:00.000Z')
    await enableOutletInventory(f.tenantId, f.outletB, '2026-11-01T00:00:00.000Z')
    await withTenant(f.tenantId, async (tx) => {
      await applyMovements(tx, { tenantId: f.tenantId, processedAt: '2026-11-25T10:00:00.000Z' }, [
        {
          outletId: f.outletA,
          skuId: f.ingTrackedSkuId,
          kind: 'IN',
          qty: parseQty('5'),
          valueIn: toMoney(50000),
          movementType: 'GR_IN',
          sourceType: 'GR_LINE',
          sourceId: newTestId(),
          occurredAt: '2026-11-25T09:00:00.000Z',
          businessDate: '2026-11-25',
          order: 1,
        },
      ])
      await applySaleStock(tx, {
        tenantId: f.tenantId,
        outletId: f.outletB,
        saleId: newTestId(),
        occurredAt: '2026-11-25T09:05:00.000Z',
        businessDate: '2026-11-25',
        processedAt: '2026-11-25T09:05:00.000Z',
        commandId: null,
        actorId: f.appUserId,
        lines: [
          {
            lineId: newTestId(),
            lineNo: 1,
            lineKind: 'ITEM',
            skuId: f.ingTrackedSkuId,
            productType: 'RETAIL',
            trackStock: true,
            qtyBase: parseQty('2'),
          },
        ],
      })
    })

    let caught: AppError | null = null
    try {
      await updateProduct(f.catalogActor, { id: f.retailProductId, productType: 'MENU_FNB' })
    } catch (err) {
      caught = err as AppError
    }
    expect(caught).toBeInstanceOf(AppError)
    expect(caught?.code).toBe('VALIDATION_FAILED')
    expect(caught?.message).toBe('admin.catalog.typeChange.stockNotZero')
    expect((caught?.meta as { params?: Record<string, string> })?.params).toMatchObject({
      count: '2',
      items: 'Outlet A (5), Outlet B (-2)',
    })
    const stillRetail = await withTenantReadOnly(f.tenantId, (tx) =>
      tx.execute<{ product_type: string }>(
        sql`SELECT product_type FROM product WHERE tenant_id = ${f.tenantId}::uuid AND id = ${f.retailProductId}::uuid`,
      ),
    )
    expect(stillRetail.rows[0]?.product_type).toBe('RETAIL')

    // Precedence check: when an OPEN bill also holds the same SKU, openBills is reported first.
    const billId = newTestId()
    const ts = '2026-11-25T11:00:00.000Z'
    const prioPush = await processPush(
      f.cashierDev,
      {
        sent_at_device: ts,
        clock_offset_ms: 0,
        commands: [
          {
            id: newTestId(),
            type: 'AppendBillEvents',
            schema_version: 2,
            device_seq: 1,
            depends_on: [],
            created_at_device: ts,
            payload: {
              bill_id: billId,
              events: [
                {
                  id: newTestId(),
                  bill_id: billId,
                  bill_seq: 1,
                  device_id: f.cashierDev.deviceId,
                  register_id: f.cashierDev.registerId,
                  device_seq: 1,
                  staff_id: f.appUserId,
                  event_type: 'BILL_OPENED',
                  payload: { table_id: f.tableA1Id, bill_ref: 'M1-0099' },
                  created_at_device: ts,
                  clock_offset_ms: 0,
                  occurred_at: ts,
                  business_date: '2026-11-25',
                  schema_version: 2,
                  app_version: 'v1.6.0',
                },
                {
                  id: newTestId(),
                  bill_id: billId,
                  bill_seq: 2,
                  device_id: f.cashierDev.deviceId,
                  register_id: f.cashierDev.registerId,
                  device_seq: 2,
                  staff_id: f.appUserId,
                  event_type: 'ITEM_ADDED',
                  payload: {
                    item_id: newTestId(),
                    line_no: 1,
                    sku_id: f.ingTrackedSkuId,
                    uom_id: f.grUomId,
                    sku_code: 'BERAS-01',
                    item_name: 'Beras Putih',
                    uom_code: 'gr',
                    qty: '1',
                    conversion_factor: '1',
                    unit_price: 25000,
                    price_source: 'TENANT_DEFAULT',
                    is_open_price: false,
                    taxable: true,
                    product_type: 'RETAIL',
                    track_stock: true,
                    modifiers: [],
                  },
                  created_at_device: ts,
                  clock_offset_ms: 0,
                  occurred_at: ts,
                  business_date: '2026-11-25',
                  schema_version: 2,
                  app_version: 'v1.6.0',
                },
              ],
            },
          },
        ],
      },
      { schemaVersion: 2, appVersion: 'v1.6.0', syncProtocol: 1, requestRef: 'ptc-prio' },
    )
    expect(prioPush.results[0]?.outcome).toBe('ACK')
    await expect(
      updateProduct(f.catalogActor, { id: f.retailProductId, productType: 'MENU_FNB' }),
    ).rejects.toMatchObject({
      message: 'admin.catalog.typeChange.openBills',
    })
  })

  it('rejects RETAIL -> MENU_FNB for pendingDocs (GR DRAFT and TRANSFER SENT) and usedAsIngredient (K-04, K-05)', async () => {
    const f = await setupFnbTenant('ptc-docs')
    await enableOutletTracking(f.actor, f.outletA)
    await enableOutletTracking(f.actor, f.outletB)

    const prodA = await createProduct(f.catalogActor, {
      categoryId: f.categoryId,
      code: 'PEND-GR',
      name: 'Produk GR',
      productType: 'RETAIL',
      baseUomId: f.pcsUomId,
      trackStock: true,
    })
    const supId = (await listSuppliers(f.actor)).find((s) => s.isSystem)!.id
    await saveGrDraft(f.actor, {
      outletId: f.outletA,
      supplierId: supId,
      noInvoiceReason: 'Test',
      lines: [{ skuId: prodA.skus[0]!.id, uomId: f.pcsUomId, qty: '1', lineValue: 1000 }],
    })
    await expect(
      updateProduct(f.catalogActor, { id: prodA.product.id, productType: 'MENU_FNB' }),
    ).rejects.toMatchObject({ message: 'admin.catalog.typeChange.pendingDocs' })

    // Transfer SENT check: give SKU 1 stock on outletA, send qty 1 to outletB (so outletA stock becomes 0 while transfer is SENT)
    const prodTr = await createProduct(f.catalogActor, {
      categoryId: f.categoryId,
      code: 'PEND-TR',
      name: 'Produk Transfer',
      productType: 'RETAIL',
      baseUomId: f.pcsUomId,
      trackStock: true,
    })
    const trSkuId = prodTr.skus[0]!.id
    await withTenant(f.tenantId, (tx) =>
      applyMovements(tx, { tenantId: f.tenantId, processedAt: '2026-11-25T08:00:00.000Z' }, [
        {
          outletId: f.outletA,
          skuId: trSkuId,
          kind: 'IN',
          qty: parseQty('2'),
          valueIn: toMoney(2000),
          movementType: 'GR_IN',
          sourceType: 'GR_LINE',
          sourceId: newTestId(),
          occurredAt: '2026-11-25T08:00:00.000Z',
          businessDate: '2026-11-25',
          order: 1,
        },
      ]),
    )
    const tr = await saveTransferDraft(f.actor, {
      fromOutletId: f.outletA,
      toOutletId: f.outletB,
      businessDate: '2026-11-25',
      lines: [{ skuId: trSkuId, uomId: f.pcsUomId, qtyInput: '2' }],
    })
    await sendTransfer(f.actor, tr.id)
    await expect(
      updateProduct(f.catalogActor, { id: prodTr.product.id, productType: 'MENU_FNB' }),
    ).rejects.toMatchObject({ message: 'admin.catalog.typeChange.pendingDocs' })

    // Recipe ingredient check (K-05)
    const ingProd = await createProduct(f.catalogActor, {
      categoryId: f.categoryId,
      code: 'ING-USED',
      name: 'Bawang Putih',
      productType: 'RETAIL',
      baseUomId: f.pcsUomId,
      trackStock: true,
    })
    await saveRecipe(f.catalogActor, {
      menuSkuId: f.menuSkuId,
      items: [{ ingredientSkuId: ingProd.skus[0]!.id, qty: '1' }],
    })
    await expect(
      updateProduct(f.catalogActor, { id: ingProd.product.id, productType: 'MENU_FNB' }),
    ).rejects.toMatchObject({ message: 'admin.catalog.typeChange.usedAsIngredient' })
  })

  it('sees stock posted by an in-flight stock document: the type change waits for it and is then rejected (BR-CAT-042)', async () => {
    const f = await setupFnbTenant('ptc-lock')
    await enableOutletInventory(f.tenantId, f.outletA, '2026-11-01T00:00:00.000Z')

    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let posted!: () => void
    const stockPosted = new Promise<void>((resolve) => {
      posted = resolve
    })
    // Stands in for GR posting: share-locks the product, adds stock, and stays uncommitted until released.
    const stockDoc = withTenant(f.tenantId, async (tx) => {
      await getSkuProductTypes(tx, f.tenantId, [f.ingTrackedSkuId], { lock: 'share' })
      await applyMovements(tx, { tenantId: f.tenantId, processedAt: '2026-11-25T10:00:00.000Z' }, [
        {
          outletId: f.outletA,
          skuId: f.ingTrackedSkuId,
          kind: 'IN',
          qty: parseQty('5'),
          valueIn: toMoney(50000),
          movementType: 'GR_IN',
          sourceType: 'GR_LINE',
          sourceId: newTestId(),
          occurredAt: '2026-11-25T09:00:00.000Z',
          businessDate: '2026-11-25',
          order: 1,
        },
      ])
      posted()
      await gate
    })
    await stockPosted

    // Without the update lock taken before the stock check, the check would see zero stock here and the
    // change would succeed once the stock document commits.
    const change = updateProduct(f.catalogActor, { id: f.retailProductId, productType: 'MENU_FNB' }).then(
      () => null,
      (err: unknown) => err as AppError,
    )
    await new Promise((resolve) => setTimeout(resolve, 400))
    release()
    await stockDoc

    const caught = await change
    expect(caught).toBeInstanceOf(AppError)
    expect(caught?.message).toBe('admin.catalog.typeChange.stockNotZero')
  })

  it('enforces RETAIL business_type restrictions and keeps dormant recipes/modifiers on MENU_FNB -> RETAIL (K-10, K-23)', async () => {
    const f = await setupFnbTenant('ptc-dorm')
    const grp = await createModifierGroup(f.catalogActor, {
      name: 'Pedas',
      selectionType: 'SINGLE',
      minSelect: 0,
      maxSelect: 1,
    })
    await createModifier(f.catalogActor, { modifierGroupId: grp.id, name: 'Extra Cabai', priceDelta: 2000 })
    await linkModifierGroupProduct(f.catalogActor, { modifierGroupId: grp.id, productId: f.menuProductId })
    await saveRecipe(f.catalogActor, {
      menuSkuId: f.menuSkuId,
      items: [{ ingredientSkuId: f.ingTrackedSkuId, qty: '1' }],
    })

    const switched = await updateProduct(f.catalogActor, {
      id: f.menuProductId,
      productType: 'RETAIL',
    })
    expect(switched.productType).toBe('RETAIL')

    const dormantCounts = await withTenantReadOnly(f.tenantId, async (tx) => {
      const r = await tx.execute<{ cnt: number }>(
        sql`SELECT count(*)::int AS cnt FROM recipe_item WHERE tenant_id = ${f.tenantId}::uuid AND menu_sku_id = ${f.menuSkuId}::uuid AND deleted_at IS NULL`,
      )
      const m = await tx.execute<{ cnt: number }>(
        sql`SELECT count(*)::int AS cnt FROM modifier_group_product WHERE tenant_id = ${f.tenantId}::uuid AND product_id = ${f.menuProductId}::uuid`,
      )
      return { recipes: r.rows[0]!.cnt, mods: m.rows[0]!.cnt }
    })
    expect(dormantCounts).toEqual({ recipes: 1, mods: 1 })

    // Now test RETAIL-only tenant: cannot create MENU_FNB or convert RETAIL -> MENU_FNB, can convert MENU_FNB -> RETAIL.
    const slug = uniqueSlug('ptc-retail-biz')
    const op = { platformUserId: newTestId(), email: `op-${slug}@example.test` }
    const retailTenant = await createTenant(op, {
      name: `Retail ${slug}`,
      slug,
      businessType: 'RETAIL',
      ownerEmail: `owner-${slug}@example.test`,
      ownerDisplayName: 'Owner',
    })
    const rActor = {
      tenantId: retailTenant.tenantId,
      appUserId: retailTenant.ownerInvite.appUserId,
      permissions: new Set(f.catalogActor.permissions),
      outletIds: null,
    }
    const cat = await createCategory(rActor, { name: 'Umum' })
    const uom = await masterTx(retailTenant.tenantId, async (c, v) => {
      return (await c.query<{ id: string }>(`INSERT INTO uom (tenant_id, version, code, name) VALUES ($1, $2, 'pcs', 'Pcs') RETURNING id`, [retailTenant.tenantId, v])).rows[0]!.id
    })

    await expect(
      createProduct(rActor, {
        categoryId: cat.id,
        code: 'M-DENY',
        name: 'Denied Menu',
        productType: 'MENU_FNB',
        baseUomId: uom,
      }),
    ).rejects.toMatchObject({ code: 'FEATURE_DISABLED' })

    const retailProd = await createProduct(rActor, {
      categoryId: cat.id,
      code: 'R-OK',
      name: 'Allowed Retail',
      productType: 'RETAIL',
      baseUomId: uom,
    })
    await expect(
      updateProduct(rActor, { id: retailProd.product.id, productType: 'MENU_FNB' }),
    ).rejects.toMatchObject({ code: 'FEATURE_DISABLED' })

    // Existing MENU_FNB in a RETAIL tenant can still be converted back to RETAIL.
    const legacyMenuId = await masterTx(retailTenant.tenantId, async (c, v) => {
      const pId = (
        await c.query<{ id: string }>(
          `INSERT INTO product (tenant_id, version, category_id, code, name, product_type, base_uom_id, track_stock) VALUES ($1, $2, $3, 'M-LEG', 'Legacy Menu', 'MENU_FNB', $4, false) RETURNING id`,
          [retailTenant.tenantId, v, cat.id, uom],
        )
      ).rows[0]!.id
      await c.query(
        `INSERT INTO sku (tenant_id, version, product_id, sku_code, is_default) VALUES ($1, $2, $3, 'M-LEG', true)`,
        [retailTenant.tenantId, v, pId],
      )
      return pId
    })
    const convertedBack = await updateProduct(rActor, { id: legacyMenuId, productType: 'RETAIL' })
    expect(convertedBack.productType).toBe('RETAIL')
  })
})
