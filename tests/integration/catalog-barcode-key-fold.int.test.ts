import { sql } from 'drizzle-orm'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { webcrypto } from 'node:crypto'
import type { Client } from 'pg'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  addBarcode,
  type CatalogActor,
  createCategory,
  createProduct,
  createUom,
  listSkuUoms,
} from '~/modules/catalog/public'
import {
  createLegalEntity,
  createOutlet,
  createTenant,
  getTenantAuthMetadataBySlug,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
import { createIdGenerator } from '~/lib/kernel'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { ownerClient, withClient } from './helpers/db'
import { bumpMasterVersion } from './helpers/master'
import { uniqueSlug, withTestTenant } from './helpers/tenants'

const testIdGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: testIdGen.newId(), email: 'op-cat-fold@example.test' }

const MIGRATION_STATEMENTS = readFileSync(
  resolve(process.cwd(), 'drizzle', '0089_barcode_key_lowercase.sql'),
  'utf8',
)
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .filter((s) => s.length > 0)

async function setupTenant(prefix: string) {
  const slug = uniqueSlug(prefix)
  const created = await createTenant(testOp, {
    name: `Tenant ${prefix}`,
    slug,
    ownerEmail: `owner-${slug}@example.test`,
    ownerDisplayName: 'Owner',
  })
  const meta = await getTenantAuthMetadataBySlug(slug)
  const idActor: IdentityAuthActor = {
    tenantId: created.tenantId,
    tenantSlug: slug,
    authOrgId: meta!.authOrgId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(PERMISSION_CODES),
    outletIds: null,
    roleCodes: ['OWNER'],
  }
  const le = await createLegalEntity(idActor, { name: 'PT Fold', isPkp: false })
  const outlet = await createOutlet(idActor, {
    legalEntityId: le.id,
    code: 'OUTA',
    name: 'Outlet A',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'INCLUSIVE',
  })
  const owner: CatalogActor = {
    tenantId: created.tenantId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(['catalog.manage']),
    outletIds: null,
  }
  return { tenantId: created.tenantId, owner, outlet }
}

async function seedTwoSkuUoms(owner: CatalogActor) {
  const cat = await createCategory(owner, { name: 'Cat' })
  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  const p1 = await createProduct(owner, { categoryId: cat.id, code: 'P1', name: 'Produk 1', baseUomId: pcs.id })
  const p2 = await createProduct(owner, { categoryId: cat.id, code: 'P2', name: 'Produk 2', baseUomId: pcs.id })
  const su1 = (await listSkuUoms(owner, p1.skus[0]!.id))[0]!
  const su2 = (await listSkuUoms(owner, p2.skus[0]!.id))[0]!
  return { su1, su2 }
}

/** Runs every statement of the migration on an open transaction connection. */
async function runMigration(client: Client): Promise<void> {
  for (const statement of MIGRATION_STATEMENTS) {
    await client.query(statement)
  }
}

/** Opens a transaction for the tenant; the caller must roll back (the test never commits). */
async function inRolledBackTx<T>(tenantId: string, fn: (client: Client) => Promise<T>): Promise<T> {
  return withClient(ownerClient, async (client) => {
    await client.query('BEGIN')
    try {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
      return await fn(client)
    } finally {
      await client.query('ROLLBACK')
    }
  })
}

describe('migration 0089: barcode_key folded to lower case', () => {
  beforeEach(() => {
    composeServer()
  })

  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  it('has the expected shape: marker header and 10 statement breakpoints', () => {
    const raw = readFileSync(resolve(process.cwd(), 'drizzle', '0089_barcode_key_lowercase.sql'), 'utf8')
    expect(raw.startsWith('-- touches-existing-data')).toBe(true)
    expect(MIGRATION_STATEMENTS).toHaveLength(11)
  })

  it('re-keys legacy rows, bumps tenant_sync once, merges unknown reports and restores FORCE RLS', async () => {
    const t = await setupTenant('fold-ok')
    const { su1, su2 } = await seedTwoSkuUoms(t.owner)
    const upper = await addBarcode(t.owner, { skuUomId: su1.id, barcode: 'AB-1' })
    const mixed = await addBarcode(t.owner, { skuUomId: su1.id, barcode: 'Kode-2' })
    const digits = await addBarcode(t.owner, { skuUomId: su2.id, barcode: '8991001000002' })
    expect(upper.barcodeKey).toBe('ab-1')

    const idKeep = testIdGen.newId()
    const idMerge = testIdGen.newId()
    await withTestTenant(t.tenantId, async (tx) => {
      await tx.execute(sql`
        INSERT INTO unknown_barcode (id, tenant_id, outlet_id, barcode, barcode_key, scan_count, first_seen_at, last_seen_at, status)
        VALUES
          (${idKeep}::uuid, ${t.tenantId}::uuid, ${t.outlet.id}::uuid, 'xy-1', 'xy-1', 3, '2026-12-02T08:00:00Z', '2026-12-04T09:00:00Z', 'OPEN'),
          (${idMerge}::uuid, ${t.tenantId}::uuid, ${t.outlet.id}::uuid, 'XY-1', 'XY-1', 2, '2026-12-01T08:00:00Z', '2026-12-03T09:00:00Z', 'IGNORED')
      `)
    })

    await inRolledBackTx(t.tenantId, async (client) => {
      // Simulate rows written before the key became case insensitive. The version guard needs a bump first.
      const legacyVersion = await bumpMasterVersion(client)
      await client.query(
        `UPDATE sku_uom_barcode SET barcode_key = upper(barcode_key), version = $2 WHERE id = ANY($1::uuid[])`,
        [[upper.id, mixed.id], legacyVersion],
      )
      const before = await client.query<{ barcode_key: string }>(
        `SELECT barcode_key FROM sku_uom_barcode WHERE id = $1`,
        [upper.id],
      )
      expect(before.rows[0]!.barcode_key).toBe('AB-1')

      await runMigration(client)

      const sync = await client.query<{ version: string | number }>(
        `SELECT version FROM tenant_sync WHERE tenant_id = $1`,
        [t.tenantId],
      )
      const syncVersion = Number(sync.rows[0]!.version)
      expect(syncVersion).toBe(legacyVersion + 1)

      const rows = await client.query<{ id: string; barcode_key: string; version: string | number }>(
        `SELECT id, barcode_key, version FROM sku_uom_barcode WHERE id = ANY($1::uuid[]) ORDER BY barcode_key`,
        [[upper.id, mixed.id, digits.id]],
      )
      const byId = new Map(rows.rows.map((r) => [r.id, r]))
      expect(byId.get(upper.id)!.barcode_key).toBe('ab-1')
      expect(byId.get(mixed.id)!.barcode_key).toBe('kode-2')
      expect(byId.get(digits.id)!.barcode_key).toBe('08991001000002')
      // Changed rows carry the new tenant version (guard rule); untouched rows keep their old version.
      expect(Number(byId.get(upper.id)!.version)).toBe(syncVersion)
      expect(Number(byId.get(mixed.id)!.version)).toBe(syncVersion)
      expect(Number(byId.get(digits.id)!.version)).toBeLessThan(syncVersion)

      const unknown = await client.query<{
        id: string
        barcode_key: string
        scan_count: number
        status: string
        first_seen_at: Date | string
        last_seen_at: Date | string
      }>(`SELECT id, barcode_key, scan_count, status, first_seen_at, last_seen_at FROM unknown_barcode WHERE tenant_id = $1`, [
        t.tenantId,
      ])
      expect(unknown.rows).toHaveLength(1)
      expect(unknown.rows[0]!.id).toBe(idKeep)
      expect(unknown.rows[0]!.barcode_key).toBe('xy-1')
      expect(unknown.rows[0]!.scan_count).toBe(5)
      expect(unknown.rows[0]!.status).toBe('OPEN')
      expect(new Date(unknown.rows[0]!.first_seen_at).toISOString()).toBe('2026-12-01T08:00:00.000Z')
      expect(new Date(unknown.rows[0]!.last_seen_at).toISOString()).toBe('2026-12-04T09:00:00.000Z')

      const force = await client.query<{ relname: string; relforcerowsecurity: boolean }>(
        `SELECT relname, relforcerowsecurity FROM pg_class WHERE relname IN ('tenant_sync', 'sku_uom_barcode', 'unknown_barcode')`,
      )
      expect(force.rows).toHaveLength(3)
      expect(force.rows.every((r) => r.relforcerowsecurity)).toBe(true)
    })
  })

  it('stops with a readable report when two active barcodes differ only by letter case', async () => {
    const t = await setupTenant('fold-clash')
    const { su1, su2 } = await seedTwoSkuUoms(t.owner)
    const first = await addBarcode(t.owner, { skuUomId: su1.id, barcode: 'ZZ-1' })
    const second = await addBarcode(t.owner, { skuUomId: su2.id, barcode: 'ZZ-2' })
    expect(first.barcodeKey).toBe('zz-1')

    await inRolledBackTx(t.tenantId, async (client) => {
      // Legacy state: the same code typed with different letter case on two SKU units.
      const legacyVersion = await bumpMasterVersion(client)
      await client.query(`UPDATE sku_uom_barcode SET barcode_key = 'ZZ-1', version = $2 WHERE id = $1`, [
        second.id,
        legacyVersion,
      ])
      await expect(runMigration(client)).rejects.toThrow(/differ only by letter case/)
    })
  })
})
