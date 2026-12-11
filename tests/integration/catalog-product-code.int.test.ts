import { sql } from 'drizzle-orm'
import { webcrypto } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import {
  type CatalogActor,
  createCategory,
  createProduct,
  createUom,
  findProductsByName,
  suggestProductCode,
} from '~/modules/catalog/public'
import { createTenant } from '~/modules/identity/public'
import { writeMaster } from '~/modules/sync/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { uniqueSlug, withTestTenant } from './helpers/tenants'

const testIdGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: testIdGen.newId(), email: 'op-cat-code@example.test' }

async function setupTenant(prefix: string) {
  const slug = uniqueSlug(prefix)
  const created = await createTenant(testOp, {
    name: `Tenant ${prefix}`,
    slug,
    ownerEmail: `owner-${slug}@example.test`,
    ownerDisplayName: 'Owner',
  })
  const owner: CatalogActor = {
    tenantId: created.tenantId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(['catalog.manage']),
    outletIds: null,
  }
  const cat = await createCategory(owner, { name: 'Minuman' })
  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces', allowFraction: false })
  return { tenantId: created.tenantId, owner, categoryId: cat.id, uomId: pcs.id }
}

async function addProduct(
  fx: Awaited<ReturnType<typeof setupTenant>>,
  code: string,
  name: string,
  isActive = true,
) {
  return createProduct(fx.owner, {
    categoryId: fx.categoryId,
    code,
    name,
    productType: 'RETAIL',
    hasVariants: false,
    baseUomId: fx.uomId,
    isActive,
  })
}

/** The app has no way to delete a product; set the tombstone directly to test how reads treat it. */
async function softDeleteProduct(actor: CatalogActor, productId: string): Promise<void> {
  await withTenant(actor.tenantId, async (tx) => {
    await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      await tx.execute(
        sql`UPDATE product SET deleted_at = now(), version = ${w.version} WHERE id = ${productId}::uuid`,
      )
    })
  })
}

async function readCounter(tenantId: string, prefix: string): Promise<number | null> {
  return withTestTenant(tenantId, async (tx) => {
    const res = await tx.execute(
      sql`SELECT last_value FROM product_code_sequence WHERE tenant_id = ${tenantId}::uuid AND prefix = ${prefix}`,
    )
    const row = res.rows[0] as { last_value: string | number } | undefined
    return row ? Number(row.last_value) : null
  })
}

describe('suggestProductCode and findProductsByName (BR-CAT-049, BR-CAT-050)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  it('suggests the first number for a fresh tenant and falls back to ITEM', async () => {
    const fx = await setupTenant('pcode1')
    expect(await suggestProductCode(fx.owner, { name: 'Kopi Susu' })).toEqual({ code: 'KOPI-0001' })
    expect(await suggestProductCode(fx.owner, { name: '+++' })).toEqual({ code: 'ITEM-0001' })
  })

  it('skips codes already used by an active product (case-insensitive)', async () => {
    const fx = await setupTenant('pcode2')
    await addProduct(fx, 'kopi-0001', 'Kopi A')
    await addProduct(fx, 'KOPI-0002', 'Kopi B')
    await addProduct(fx, 'KOPI-0004', 'Kopi C')
    expect(await suggestProductCode(fx.owner, { name: 'Kopi Susu' })).toEqual({ code: 'KOPI-0003' })
  })

  it('starts after the counter and still skips used codes', async () => {
    const fx = await setupTenant('pcode3')
    await withTestTenant(fx.tenantId, async (tx) => {
      await tx.execute(
        sql`INSERT INTO product_code_sequence (tenant_id, prefix, last_value) VALUES (${fx.tenantId}::uuid, 'KOPI', 5)`,
      )
    })
    expect(await suggestProductCode(fx.owner, { name: 'Kopi Susu' })).toEqual({ code: 'KOPI-0006' })
    await addProduct(fx, 'KOPI-0006', 'Kopi D')
    expect(await suggestProductCode(fx.owner, { name: 'Kopi Susu' })).toEqual({ code: 'KOPI-0007' })
  })

  it('does not move the counter when suggesting', async () => {
    const fx = await setupTenant('pcode4')
    await suggestProductCode(fx.owner, { name: 'Kopi Susu' })
    const rows = await withTestTenant(fx.tenantId, async (tx) => {
      const res = await tx.execute(sql`SELECT prefix FROM product_code_sequence`)
      return res.rows
    })
    expect(rows).toHaveLength(0)
  })

  it('rejects an empty name', async () => {
    const fx = await setupTenant('pcode5')
    await expect(suggestProductCode(fx.owner, { name: '   ' })).rejects.toThrow()
  })

  it('finds duplicate names ignoring case and spaces, including inactive products', async () => {
    const fx = await setupTenant('pcode6')
    const inactive = await addProduct(fx, 'KP-1', 'Kopi Susu', false)
    const r1 = await findProductsByName(fx.owner, { name: '  kopi SUSU ' })
    expect(r1).toEqual({ total: 1, firstCode: 'KP-1' })

    const r2 = await findProductsByName(fx.owner, { name: 'Kopi Susu', excludeProductId: inactive.product.id })
    expect(r2).toEqual({ total: 0, firstCode: null })
  })

  it('ignores deleted products and reports the smallest code first', async () => {
    const fx = await setupTenant('pcode7')
    const gone = await addProduct(fx, 'KP-0', 'Teh Botol')
    await addProduct(fx, 'KP-2', 'Teh Botol')
    await addProduct(fx, 'KP-1', 'Teh Botol')
    await softDeleteProduct(fx.owner, gone.product.id)
    expect(await findProductsByName(fx.owner, { name: 'Teh Botol' })).toEqual({ total: 2, firstCode: 'KP-1' })
  })

  it('requires catalog.manage', async () => {
    const fx = await setupTenant('pcode8')
    const viewer: CatalogActor = { ...fx.owner, permissions: new Set(['catalog.view']) }
    await expect(suggestProductCode(viewer, { name: 'Kopi' })).rejects.toThrow()
    await expect(findProductsByName(viewer, { name: 'Kopi' })).rejects.toThrow()
  })

  it('raises the counter only when the code is still the generated suggestion', async () => {
    const fx = await setupTenant('pcode9')
    const base = {
      categoryId: fx.categoryId,
      productType: 'RETAIL' as const,
      hasVariants: false,
      baseUomId: fx.uomId,
    }

    await createProduct(fx.owner, { ...base, code: 'KOPI-0003', name: 'Kopi A', codeSource: 'auto' })
    expect(await readCounter(fx.tenantId, 'KOPI')).toBe(3)

    // A manual code never moves the counter, even when it has the generated shape.
    await createProduct(fx.owner, { ...base, code: 'KOPI-0010', name: 'Kopi B', codeSource: 'manual' })
    expect(await readCounter(fx.tenantId, 'KOPI')).toBe(3)

    // Default source is manual.
    await createProduct(fx.owner, { ...base, code: 'KOPI-0011', name: 'Kopi C' })
    expect(await readCounter(fx.tenantId, 'KOPI')).toBe(3)

    // The counter never goes down.
    await createProduct(fx.owner, { ...base, code: 'KOPI-0002', name: 'Kopi D', codeSource: 'auto' })
    expect(await readCounter(fx.tenantId, 'KOPI')).toBe(3)

    // A code that is not generator-shaped is ignored even when flagged auto.
    await createProduct(fx.owner, { ...base, code: 'KP-9', name: 'Kopi E', codeSource: 'auto' })
    expect(await readCounter(fx.tenantId, 'KP')).toBeNull()
  })

  it('ignores a flagged code that is far above the counter, so a client cannot inflate it', async () => {
    const fx = await setupTenant('pcode9b')
    const base = {
      categoryId: fx.categoryId,
      productType: 'RETAIL' as const,
      hasVariants: false,
      baseUomId: fx.uomId,
    }

    await createProduct(fx.owner, { ...base, code: 'KOPI-0003', name: 'Kopi A', codeSource: 'auto' })
    await createProduct(fx.owner, { ...base, code: 'KOPI-999999999', name: 'Kopi B', codeSource: 'auto' })
    expect(await readCounter(fx.tenantId, 'KOPI')).toBe(3)
    expect(await suggestProductCode(fx.owner, { name: 'Kopi Susu' })).toEqual({ code: 'KOPI-0004' })
  })

  it('rejects a taken code without moving the counter and suggests the next number', async () => {
    const fx = await setupTenant('pcode10')
    const base = {
      categoryId: fx.categoryId,
      productType: 'RETAIL' as const,
      hasVariants: false,
      baseUomId: fx.uomId,
    }

    await createProduct(fx.owner, { ...base, code: 'TEH-0001', name: 'Teh A', codeSource: 'auto' })
    await expect(
      createProduct(fx.owner, { ...base, code: 'teh-0001', name: 'Teh B', codeSource: 'auto' }),
    ).rejects.toThrow(/admin\.catalog\.(productCodeTaken|skuCodeTaken)/)
    expect(await readCounter(fx.tenantId, 'TEH')).toBe(1)
    expect(await suggestProductCode(fx.owner, { name: 'Teh Botol' })).toEqual({ code: 'TEH-0002' })
  })

  it('never reuses a deleted generated number', async () => {
    const fx = await setupTenant('pcode11')
    const base = {
      categoryId: fx.categoryId,
      productType: 'RETAIL' as const,
      hasVariants: false,
      baseUomId: fx.uomId,
    }

    const created = await createProduct(fx.owner, { ...base, code: 'ROTI-0001', name: 'Roti A', codeSource: 'auto' })
    await softDeleteProduct(fx.owner, created.product.id)
    expect(await suggestProductCode(fx.owner, { name: 'Roti Bakar' })).toEqual({ code: 'ROTI-0002' })
  })
})
