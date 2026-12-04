import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { barcodeKey } from '~/modules/catalog/shared'
import { tenantDbName } from '../locks/names'
import { closeTenantDb, openTenantDb, type SolvaDb } from '../db/solva-db'
import { findByBarcode } from './catalog.repo'
import { applyMasterRows, type PullMasterRow } from './master.repo'

const TENANT = '0192a000-0000-7000-8000-00000000d404'

afterEach(async () => {
  closeTenantDb(TENANT)
  await Dexie.delete(tenantDbName(TENANT))
})

function skuUomRow(id: string, skuId: string): PullMasterRow {
  return {
    entity: 'sku_uom',
    op: 'upsert',
    id,
    payload: {
      id,
      sku_id: skuId,
      uom_id: 'uom-pcs',
      conversion_factor: '1.0000',
      is_base: true,
    },
  }
}

function barcodeRow(id: string, skuUomId: string, barcode: string): PullMasterRow {
  return {
    entity: 'sku_uom_barcode',
    op: 'upsert',
    id,
    payload: {
      id,
      sku_uom_id: skuUomId,
      barcode,
      barcode_key: barcodeKey(barcode),
      is_primary: true,
      sort_order: 0,
    },
  }
}

async function seedCatalog(db: SolvaDb): Promise<void> {
  await db.transaction('rw', [db.sku_uom, db.sku_uom_barcode, db.sku, db.product], async (tx) => {
    await applyMasterRows(tx, [
      { entity: 'product', op: 'upsert', id: 'p-1', payload: { id: 'p-1', name: 'Susu', code: 'SUSU' } },
      { entity: 'sku', op: 'upsert', id: 'sku-a', payload: { id: 'sku-a', product_id: 'p-1', sku_code: 'SUSU-A' } },
      { entity: 'sku', op: 'upsert', id: 'sku-b', payload: { id: 'sku-b', product_id: 'p-1', sku_code: 'SUSU-B' } },
      skuUomRow('su-a', 'sku-a'),
      skuUomRow('su-b', 'sku-b'),
      barcodeRow('bc-a', 'su-a', '1111'),
      barcodeRow('bc-b', 'su-b', '2222'),
    ])
  })
}

describe('applyMasterRows with moving barcodes (EC-138)', () => {
  it('applies a page that swaps barcodes between two sku_uom rows', async () => {
    const db = await openTenantDb(TENANT)
    await seedCatalog(db)

    await db.transaction('rw', [db.sku_uom, db.sku_uom_barcode, db.sku, db.product], async (tx) => {
      await applyMasterRows(tx, [
        barcodeRow('bc-a2', 'su-a', '2222'),
        barcodeRow('bc-b2', 'su-b', '1111'),
        { entity: 'sku_uom_barcode', op: 'delete', id: 'bc-a' },
        { entity: 'sku_uom_barcode', op: 'delete', id: 'bc-b' },
      ])
    })

    expect((await findByBarcode(db, '1111'))?.sku.id).toBe('sku-b')
    expect((await findByBarcode(db, '2222'))?.sku.id).toBe('sku-a')
  })

  it('applies a page that moves a barcode to a new row and deletes the old row', async () => {
    const db = await openTenantDb(TENANT)
    await seedCatalog(db)

    await db.transaction('rw', [db.sku_uom, db.sku_uom_barcode, db.sku, db.product], async (tx) => {
      await applyMasterRows(tx, [
        skuUomRow('su-b2', 'sku-b'),
        barcodeRow('bc-b2', 'su-b2', '1111'),
        { entity: 'sku_uom_barcode', op: 'delete', id: 'bc-a' },
        { entity: 'sku_uom', op: 'delete', id: 'su-a' },
      ])
    })

    expect(await db.sku_uom.get('su-a')).toBeUndefined()
    expect((await findByBarcode(db, '1111'))?.skuUom.id).toBe('su-b2')
  })

  it('finds the same row for UPC-A and EAN-13 spellings and supports several barcodes per unit (BR-CAT-026)', async () => {
    const db = await openTenantDb(TENANT)
    await seedCatalog(db)
    await db.transaction('rw', [db.sku_uom, db.sku_uom_barcode, db.sku, db.product], async (tx) => {
      await applyMasterRows(tx, [barcodeRow('bc-a3', 'su-a', '0036000291452')])
    })
    expect((await findByBarcode(db, '036000291452'))?.skuUom.id).toBe('su-a')
    expect((await findByBarcode(db, '0036000291452'))?.skuUom.id).toBe('su-a')
    expect((await findByBarcode(db, '1111'))?.skuUom.id).toBe('su-a')
  })
})
