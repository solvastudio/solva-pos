import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { tenantDbName } from '../locks/names'
import { STORES_V1 } from './schema-v1'
import { STORES_V2 } from './schema-v2'
import { STORES_V3 } from './schema-v3'
import { STORES_V4 } from './schema-v4'
import { closeTenantDb, openTenantDb, SolvaDb } from './solva-db'

const T1 = '0192a000-0000-7000-8000-00000000a001'
const T2 = '0192a000-0000-7000-8000-00000000a002'

afterEach(async () => {
  closeTenantDb(T1)
  closeTenantDb(T2)
  await Dexie.delete(tenantDbName(T1))
  await Dexie.delete(tenantDbName(T2))
})

describe('pos/db/solva-db & schema-v1', () => {
  it('defines all 48 v1 stores matching docs/SCHEMA.md §6.3 plus pull_stage', () => {
    const storeNames = Object.keys(STORES_V1)
    expect(storeNames).toHaveLength(48)
    expect(STORES_V1.sale).toBe(
      'id, &invoice_no, [register_id+invoice_period+invoice_seq], business_date, shift_id, bill_id, [sync_status+business_date]',
    )
    expect(STORES_V1.sku_uom).toBe('id, &barcode, [sku_id+uom_id], sku_id')
    expect(STORES_V2.sku_uom).toBe('id, barcode, [sku_id+uom_id], sku_id')
    expect(STORES_V3.sku_uom).toBe('id, [sku_id+uom_id], sku_id')
    expect(STORES_V3.sku_uom_barcode).toBe('id, barcode_key, barcode, sku_uom_id')
    expect(STORES_V3.unknown_barcode_local).toBe('barcode_key')
    expect(STORES_V4).toEqual({})
    expect(STORES_V1.pull_stage).toBe('++seq, cycle_id')
    expect(STORES_V1.device_log).toBe('++id, &ref_local, [send_status+id]')
  })

  it('rejects slugs, caches one instance per tenantId, sets dexie_version to the current version, and isolates DBs per tenant', async () => {
    await expect(openTenantDb('kopi-slug')).rejects.toThrow(/Invalid tenantId UUID/i)

    const db1a = await openTenantDb(T1)
    const db1b = await openTenantDb(T1)
    expect(db1a).toBe(db1b)
    expect(db1a.name).toBe(`solva-pos:${T1}`)
    expect(db1a.verno).toBe(5)

    const ver = await db1a.meta.get('dexie_version')
    expect(ver?.value).toBe(5)

    const db2 = await openTenantDb(T2)
    expect(db2).not.toBe(db1a)
    expect(db2.name).toBe(`solva-pos:${T2}`)
  })

  it('upgrades an existing v1 database to the current version without losing master rows', async () => {
    class PureV1Db extends SolvaDb {
      protected override registerUpgradeHooks(): void {
        // Pure v1 database to simulate a device installed before v2.
      }
    }
    const v1 = new PureV1Db(T1)
    await v1.open()
    await v1.meta.put({ key: 'dexie_version', value: 1 })
    await v1.sku_uom.put({
      id: 'su-1',
      sku_id: 'sku-1',
      uom_id: 'uom-1',
      conversion_factor: '1.0000',
      is_base: true,
      barcode: '8991001000002',
    })
    v1.close()

    const db = await openTenantDb(T1)
    expect(db.verno).toBe(5)
    expect((await db.meta.get('dexie_version'))?.value).toBe(5)
    expect((await db.sku_uom.get('su-1'))?.barcode).toBe('8991001000002')
  })

  it('upgrades v2 to v3: keeps sku_uom rows and resets the pull cursor', async () => {
    class PureV2Db extends SolvaDb {
      protected override registerUpgradeHooks(): void {
        this.version(2).stores(STORES_V2)
      }
    }
    const v2 = new PureV2Db(T1)
    await v2.open()
    await v2.meta.put({ key: 'dexie_version', value: 2 })
    await v2.meta.put({
      key: 'cursor',
      value: { version: 42, id: '0192a000-0000-7000-8000-000000000042' },
    })
    await v2.sku_uom.put({
      id: 'su-1',
      sku_id: 'sku-1',
      uom_id: 'uom-1',
      conversion_factor: '1.0000',
      is_base: true,
    })
    v2.close()

    const db = await openTenantDb(T1)
    expect(db.verno).toBe(5)
    expect((await db.meta.get('dexie_version'))?.value).toBe(5)
    expect((await db.meta.get('cursor'))?.value).toBeNull()
    expect(await db.sku_uom.get('su-1')).toBeDefined()
    expect(await db.sku_uom_barcode.count()).toBe(0)
    expect(await db.unknown_barcode_local.count()).toBe(0)
  })

  it('upgrades v4 to v5 by resetting cursor and clearing pull_stage', async () => {
    class PureV4Db extends SolvaDb {
      protected override registerUpgradeHooks(): void {
        this.version(4).stores(STORES_V4)
      }
    }
    const v4 = new PureV4Db(T2)
    await v4.open()
    await v4.meta.put({ key: 'dexie_version', value: 4 })
    await v4.meta.put({ key: 'cursor', value: { version: 99, id: '0192a000-0000-7000-8000-000000000099' } })
    await v4.table('pull_stage').put({ id: 'ps-1', entity: 'product', row: {} })
    v4.close()

    const db = await openTenantDb(T2)
    expect(db.verno).toBe(5)
    expect((await db.meta.get('dexie_version'))?.value).toBe(5)
    expect((await db.meta.get('cursor'))?.value).toBeNull()
    expect(await db.pull_stage.count()).toBe(0)
  })
})
