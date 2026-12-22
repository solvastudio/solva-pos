import { webcrypto } from 'node:crypto'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import {
  __clearImportPlansForTests,
  addBarcode,
  addSkuUom,
  commitCatalogImport,
  commitUomImport,
  createCategory,
  createProduct,
  createUom,
  listSkuUoms,
  openCatalogExport,
  previewCatalogImport,
  previewUomImport,
  removeSkuUom,
  type CatalogActor,
} from '~/modules/catalog/public'
import {
  __clearDeviceAuthCacheForTests,
  __clearTenantCacheForTests,
  createTenant,
} from '~/modules/identity/public'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { collectCsv } from '../helpers/collect-stream'
import { uniqueSlug } from './helpers/tenants'

const testIdGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: testIdGen.newId(), email: 'op-auto-bc@example.test' }

const CATALOG_HEADER = 'category,product_code,product_name,type,base_uom,sku_code,barcode,active'

async function setup(prefix: string) {
  const slug = uniqueSlug(prefix)
  const created = await createTenant(testOp, {
    name: `AutoBc ${slug}`,
    slug,
    ownerEmail: `owner-${slug}@example.test`,
    ownerDisplayName: 'Owner',
  })
  const owner: CatalogActor = {
    tenantId: created.tenantId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(['catalog.manage', 'catalog.import', 'catalog.export']),
    outletIds: null,
  }
  const cat = await createCategory(owner, { name: 'Minuman' })
  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  const dus = await createUom(owner, { code: 'dus', name: 'Dus' })
  return { owner, cat, pcs, dus }
}

/** `SKU:uom` -> barcode cell of the uoms.csv export. */
async function exportedBarcodes(owner: CatalogActor): Promise<Record<string, string>> {
  const csv = await collectCsv(
    await openCatalogExport(owner, { kind: 'uom', filter: {}, template: false }),
  )
  const out: Record<string, string> = {}
  for (const line of csv.trim().split(/\r?\n/).slice(1)) {
    const [skuCode, uomCode, , , barcode] = line.split(',')
    out[`${skuCode}:${uomCode}`] = barcode ?? ''
  }
  return out
}

/** A retail product without any barcode, with a second unit "dus". */
async function productWithTwoUnits(fx: Awaited<ReturnType<typeof setup>>) {
  const product = await createProduct(fx.owner, {
    categoryId: fx.cat.id,
    code: 'GULA',
    name: 'Gula',
    baseUomId: fx.pcs.id,
  })
  const skuId = product.skus[0]!.id
  await addSkuUom(fx.owner, { skuId, uomId: fx.dus.id, conversionFactor: '12' })
  const units = await listSkuUoms(fx.owner, skuId)
  return {
    skuId,
    baseSkuUomId: units.find((u) => u.uomId === fx.pcs.id)!.id,
    dusSkuUomId: units.find((u) => u.uomId === fx.dus.id)!.id,
  }
}

beforeEach(() => {
  resetCompositionForTests()
  composeServer()
  resetLimitersForTests()
  __clearDeviceAuthCacheForTests()
  __clearTenantCacheForTests()
  __clearImportPlansForTests()
})

afterEach(() => {
  __clearImportPlansForTests()
})

afterAll(async () => {
  await closePools()
})

describe('auto internal barcodes on catalog.csv import (BR-CAT-062)', () => {
  it('generates only for retail items without a barcode and avoids codes typed in the file', async () => {
    const fx = await setup('auto-bc-add')
    const csv = [
      CATALOG_HEADER,
      'Minuman,GULA,Gula,RETAIL,pcs,GULA,,Y',
      'Minuman,TEH,Teh,RETAIL,pcs,TEH,2000000000015,Y',
      'Minuman,LATTE,Latte,MENU_FNB,pcs,LATTE,,Y',
      'Minuman,LAMA,Lama,RETAIL,pcs,LAMA,,N',
      'Minuman,KOPI,Kopi,RETAIL,pcs,KOPI,,Y',
    ].join('\n')

    const preview = await previewCatalogImport(fx.owner, csv, 'catalog.csv', 'add', undefined, {
      generateBarcodes: true,
    })
    expect(preview.valid).toBe(true)
    expect(preview.generatedBarcodeCount).toBe(2)
    expect(preview.barcodeSkippedSkuCount).toBe(2)
    expect(preview.summary.sku_uom_barcode!.create).toBe(3)

    await commitCatalogImport(fx.owner, preview.token!)
    const barcodes = await exportedBarcodes(fx.owner)
    expect(barcodes['TEH:pcs']).toBe('2000000000015')
    expect(barcodes['GULA:pcs']).toBe('2000000000022')
    expect(barcodes['KOPI:pcs']).toBe('2000000000039')
    expect(barcodes['LATTE:pcs'] ?? '').toBe('')
    expect(barcodes['LAMA:pcs'] ?? '').toBe('')
  })

  it('generates nothing when the option is off', async () => {
    const fx = await setup('auto-bc-off')
    const csv = [CATALOG_HEADER, 'Minuman,GULA,Gula,RETAIL,pcs,GULA,,Y'].join('\n')

    const preview = await previewCatalogImport(fx.owner, csv, 'catalog.csv', 'add')
    expect(preview.generatedBarcodeCount).toBeUndefined()

    await commitCatalogImport(fx.owner, preview.token!)
    expect((await exportedBarcodes(fx.owner))['GULA:pcs']).toBe('')
  })

  it('covers stored derived units in update mode and does nothing the second time', async () => {
    const fx = await setup('auto-bc-upd')
    await productWithTwoUnits(fx)
    const csv = [CATALOG_HEADER, 'Minuman,GULA,Gula,RETAIL,pcs,GULA,,Y'].join('\n')

    const preview = await previewCatalogImport(fx.owner, csv, 'catalog.csv', 'update', undefined, {
      generateBarcodes: true,
    })
    expect(preview.generatedBarcodeCount).toBe(2)
    await commitCatalogImport(fx.owner, preview.token!)

    const barcodes = await exportedBarcodes(fx.owner)
    expect(barcodes['GULA:pcs']).toMatch(/^20\d{11}$/)
    expect(barcodes['GULA:dus']).toMatch(/^20\d{11}$/)
    expect(barcodes['GULA:dus']).not.toBe(barcodes['GULA:pcs'])

    const again = await previewCatalogImport(fx.owner, csv, 'catalog.csv', 'update', undefined, {
      generateBarcodes: true,
    })
    expect(again.generatedBarcodeCount).toBe(0)
    expect((await commitCatalogImport(fx.owner, again.token!)).versionBumped).toBe(false)
  })

  it('rejects the commit when a target unit was removed after the preview', async () => {
    const fx = await setup('auto-bc-removed')
    const { dusSkuUomId } = await productWithTwoUnits(fx)
    const csv = [CATALOG_HEADER, 'Minuman,GULA,Gula,RETAIL,pcs,GULA,,Y'].join('\n')

    const preview = await previewCatalogImport(fx.owner, csv, 'catalog.csv', 'update', undefined, {
      generateBarcodes: true,
    })
    await removeSkuUom(fx.owner, dusSkuUomId)

    await expect(commitCatalogImport(fx.owner, preview.token!)).rejects.toThrow(
      'admin.import.dataChanged',
    )
  })

  it('rejects the commit when a target gained a barcode after the preview', async () => {
    const fx = await setup('auto-bc-race')
    const { baseSkuUomId } = await productWithTwoUnits(fx)
    const csv = [CATALOG_HEADER, 'Minuman,GULA,Gula,RETAIL,pcs,GULA,,Y'].join('\n')

    const preview = await previewCatalogImport(fx.owner, csv, 'catalog.csv', 'update', undefined, {
      generateBarcodes: true,
    })
    await addBarcode(fx.owner, { skuUomId: baseSkuUomId, barcode: '8991001000002' })

    await expect(commitCatalogImport(fx.owner, preview.token!)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    })
  })
})

describe('auto internal barcodes on uoms.csv import (BR-CAT-062)', () => {
  const header = 'sku_code,uom,factor,is_base,barcode'

  it('rejects the commit when a target unit was removed after the preview', async () => {
    const fx = await setup('auto-bc-uom-rm')
    const { dusSkuUomId } = await productWithTwoUnits(fx)
    const csv = [header, 'GULA,dus,12,N,'].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'update', undefined, {
      generateBarcodes: true,
    })
    await removeSkuUom(fx.owner, dusSkuUomId)

    await expect(commitUomImport(fx.owner, preview.token!)).rejects.toThrow('admin.import.dataChanged')
  })

  it('generates for base and derived rows without a barcode in update mode', async () => {
    const fx = await setup('auto-bc-uom-upd')
    await productWithTwoUnits(fx)
    const csv = [header, 'GULA,pcs,1,Y,', 'GULA,dus,12,N,'].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'update', undefined, {
      generateBarcodes: true,
    })
    expect(preview.generatedBarcodeCount).toBe(2)
    expect(preview.summary.sku_uom_barcode!.create).toBe(2)
    await commitUomImport(fx.owner, preview.token!)

    const barcodes = await exportedBarcodes(fx.owner)
    expect(barcodes['GULA:pcs']).toMatch(/^20\d{11}$/)
    expect(barcodes['GULA:dus']).toMatch(/^20\d{11}$/)
  })

  it('does not generate for a base row whose barcode cell is filled', async () => {
    const fx = await setup('auto-bc-uom-base')
    await productWithTwoUnits(fx)
    const csv = [header, 'GULA,pcs,1,Y,8991001000002'].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'update', undefined, {
      generateBarcodes: true,
    })
    expect(preview.generatedBarcodeCount).toBe(0)
  })

  it('generates for a new unit in add mode', async () => {
    const fx = await setup('auto-bc-uom-add')
    await createProduct(fx.owner, {
      categoryId: fx.cat.id,
      code: 'GULA',
      name: 'Gula',
      baseUomId: fx.pcs.id,
    })
    const csv = [header, 'GULA,dus,12,N,'].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'add', undefined, {
      generateBarcodes: true,
    })
    expect(preview.generatedBarcodeCount).toBe(1)
    await commitUomImport(fx.owner, preview.token!)

    const barcodes = await exportedBarcodes(fx.owner)
    expect(barcodes['GULA:dus']).toBe('2000000000015')
    expect(barcodes['GULA:pcs']).toBe('')
  })
})
