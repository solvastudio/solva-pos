import { webcrypto } from 'node:crypto'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import { listAudit, type AuditActorContext } from '~/modules/audit/public'
import {
  __clearHasTransactionsPortForTests,
  __clearImportPlansForTests,
  addBarcode,
  addSkuUom,
  commitUomImport,
  createCategory,
  createProduct,
  createUom,
  listSkuUoms,
  openCatalogExport,
  previewUomImport,
  removeSkuUom,
  type CatalogActor,
} from '~/modules/catalog/public'
import { UOM_CSV_COLUMNS } from '~/modules/catalog/shared'
import {
  __clearDeviceAuthCacheForTests,
  __clearTenantCacheForTests,
  createTenant,
  getTenantAuthMetadataBySlug,
} from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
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

const testOp = { platformUserId: testIdGen.newId(), email: 'op-uom-imp@example.test' }

async function setupUomFixture(prefix: string) {
  const slug = uniqueSlug(prefix)
  const created = await createTenant(testOp, {
    name: `UomImp ${slug}`,
    slug,
    ownerEmail: `owner-${slug}@example.test`,
    ownerDisplayName: 'Owner',
  })
  const meta = await getTenantAuthMetadataBySlug(slug)
  const owner: CatalogActor = {
    tenantId: created.tenantId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(['catalog.manage', 'catalog.import', 'catalog.export']),
    outletIds: null,
  }
  const auditActor: AuditActorContext = {
    tenantId: created.tenantId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(PERMISSION_CODES),
    outletIds: null,
  }

  const cat = await createCategory(owner, { name: 'Minuman' })
  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  const dus = await createUom(owner, { code: 'dus', name: 'Dus' })
  const pak = await createUom(owner, { code: 'pak', name: 'Pak' })

  const p1 = await createProduct(owner, {
    categoryId: cat.id,
    code: 'KOPI-01',
    name: 'Kopi Sachet',
    productType: 'RETAIL',
    baseUomId: pcs.id,
  })
  const sku1Id = p1.skus[0]!.id
  const sku1Uoms = await listSkuUoms(owner, sku1Id)
  const baseSu = sku1Uoms.find((u) => u.uomId === pcs.id)!
  await addBarcode(owner, { skuUomId: baseSu.id, barcode: '8991000000011' })

  const dusSu = await addSkuUom(owner, { skuId: sku1Id, uomId: dus.id, conversionFactor: '12' })
  await addBarcode(owner, { skuUomId: dusSu.id, barcode: '8991000000127' })

  return {
    tenantId: created.tenantId,
    authOrgId: meta!.authOrgId,
    owner,
    auditActor,
    cat,
    pcs,
    dus,
    pak,
    p1,
    sku1Id,
    baseSu,
    dusSu,
  }
}

beforeEach(() => {
  resetCompositionForTests()
  composeServer()
  resetLimitersForTests()
  __clearDeviceAuthCacheForTests()
  __clearTenantCacheForTests()
  __clearHasTransactionsPortForTests()
  __clearImportPlansForTests()
})

afterEach(() => {
  __clearHasTransactionsPortForTests()
  __clearImportPlansForTests()
})

afterAll(async () => {
  await closePools()
})

describe('UOM & Barcode CSV export/import', () => {
  it('1-2. exports uoms.csv with base & derived UOMs and round-trips without bumping version', async () => {
    const fx = await setupUomFixture('uom-rt')

    const csv = await collectCsv(
      await openCatalogExport(fx.owner, { kind: 'uom', filter: {}, template: false }),
    )
    const lines = csv.trim().split('\n')
    expect(lines).toHaveLength(3)
    expect(lines[0]).toBe(UOM_CSV_COLUMNS.join(','))
    expect(csv).toContain('KOPI-01,pcs,1,Y,8991000000011,Kopi Sachet,')
    expect(csv).toContain('KOPI-01,dus,12,N,8991000000127,Kopi Sachet,')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'update')
    expect(preview.valid).toBe(true)
    expect(preview.summary.sku_uom).toMatchObject({ create: 0, update: 0, unchanged: 2 })

    const committed = await commitUomImport(fx.owner, preview.token!)
    expect(committed.versionBumped).toBe(false)
    expect(committed.version).toBeNull()
  })

  it('3. adds new derived UOM pak with multiple barcodes and records IMPORT audit with shared batchId', async () => {
    const fx = await setupUomFixture('uom-add')
    const csv = [
      'sku_code,uom,factor,is_base,barcode',
      'KOPI-01,pak,6,N,8991009990001|8991009990002',
    ].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'add')
    expect(preview.valid).toBe(true)
    expect(preview.summary.sku_uom).toMatchObject({ create: 1, update: 0, unchanged: 0 })
    expect(preview.summary.sku_uom_barcode).toMatchObject({ create: 2 })

    const committed = await commitUomImport(fx.owner, preview.token!)
    expect(committed.versionBumped).toBe(true)
    expect(committed.created.sku_uom).toBe(1)
    expect(committed.created.sku_uom_barcode).toBe(2)

    const uomsAfter = await listSkuUoms(fx.owner, fx.sku1Id)
    const pakRow = uomsAfter.find((u) => u.uomId === fx.pak.id)
    expect(pakRow).toBeDefined()
    expect(Number(pakRow!.conversionFactor)).toBe(6)

    const audit = await listAudit(fx.auditActor, { limit: 50 })
    const importEntries = audit.rows.filter(
      (r) =>
        r.channel === 'IMPORT' &&
        (r.action === 'sku_uom.created' || r.action === 'sku_uom_barcode.created'),
    )
    expect(importEntries.length).toBeGreaterThanOrEqual(3)
    const batchIds = new Set(importEntries.map((r) => r.batchId))
    expect(batchIds.size).toBe(1)
    expect(importEntries[0]!.batchId).toBeTruthy()
  })

  it('4. rejects factor change on existing derived or base UOM with FACTOR_CHANGE_NOT_ALLOWED', async () => {
    const fx = await setupUomFixture('uom-factor')
    const csv = [
      'sku_code,uom,factor,barcode',
      'KOPI-01,dus,24,',
      'KOPI-01,pcs,2,',
    ].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'update')
    expect(preview.valid).toBe(false)
    expect(preview.errors).toHaveLength(2)
    expect(preview.errors[0]).toMatchObject({
      row: 2,
      column: 'factor',
      code: 'FACTOR_CHANGE_NOT_ALLOWED',
      messageKey: 'import.error.factorChangeNotAllowed',
    })
    expect(preview.errors[1]).toMatchObject({
      row: 3,
      column: 'factor',
      code: 'FACTOR_CHANGE_NOT_ALLOWED',
      messageKey: 'import.error.factorChangeNotAllowed',
    })
  })

  it('5. replaces derived UOM barcodes cleanly with deleted + created audit entries in one batch', async () => {
    const fx = await setupUomFixture('uom-replace-bc')
    const csv = [
      'sku_code,uom,factor,barcode',
      'KOPI-01,dus,12,8991000000998|8991000000999',
    ].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'update')
    expect(preview.valid).toBe(true)
    expect(preview.summary.sku_uom_barcode).toMatchObject({
      create: 2,
      deactivate: 1,
    })

    const committed = await commitUomImport(fx.owner, preview.token!)
    expect(committed.versionBumped).toBe(true)

    const exportedCsv = await collectCsv(
      await openCatalogExport(fx.owner, { kind: 'uom', filter: {}, template: false }),
    )
    expect(exportedCsv).toContain('KOPI-01,dus,12,N,8991000000998|8991000000999,Kopi Sachet,')

    const audit = await listAudit(fx.auditActor, { limit: 50 })
    const bcEntries = audit.rows.filter(
      (r) =>
        r.channel === 'IMPORT' &&
        (r.action === 'sku_uom_barcode.deleted' || r.action === 'sku_uom_barcode.created'),
    )
    const actions = new Set(bcEntries.map((r) => r.action))
    expect(actions.has('sku_uom_barcode.deleted')).toBe(true)
    expect(actions.has('sku_uom_barcode.created')).toBe(true)
    expect(new Set(bcEntries.map((r) => r.batchId)).size).toBe(1)
  })

  it('6. ignores different barcode on base UOM row with a warning and does not bump version', async () => {
    const fx = await setupUomFixture('uom-base-warn')
    const csv = [
      'sku_code,uom,factor,is_base,barcode',
      'KOPI-01,pcs,1,Y,8991000000777',
    ].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'update')
    expect(preview.valid).toBe(true)
    expect(preview.warnings.some((w) => w.includes('Base UOM rows are read-only'))).toBe(true)

    const committed = await commitUomImport(fx.owner, preview.token!)
    expect(committed.versionBumped).toBe(false)
  })

  it('7. rejects new derived UOM in update mode with import.error.newUomNotAllowed', async () => {
    const fx = await setupUomFixture('uom-update-only')
    const csv = ['sku_code,uom,factor', 'KOPI-01,pak,6'].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'update')
    expect(preview.valid).toBe(false)
    expect(preview.errors[0]).toMatchObject({
      row: 2,
      column: 'uom',
      code: 'UNKNOWN_UOM',
      messageKey: 'import.error.newUomNotAllowed',
    })
  })

  it('7b. Add rejects an existing derived UOM and the base UOM with SKU_UOM_EXISTS, and counts the rows', async () => {
    const fx = await setupUomFixture('uom-add-exists')
    const csv = [
      'sku_code,uom,factor',
      'KOPI-01,dus,12',
      'KOPI-01,pcs,1',
      'KOPI-01,pak,6',
    ].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'add')
    expect(preview.valid).toBe(false)
    expect(preview.errors).toHaveLength(2)
    expect(preview.errors.map((e) => [e.row, e.code, e.column])).toEqual([
      [2, 'SKU_UOM_EXISTS', 'uom'],
      [3, 'SKU_UOM_EXISTS', 'uom'],
    ])
    expect(preview.errors[0]!.messageKey).toBe('import.error.skuUomExists')
    expect(preview.modeMismatch).toEqual({ mode: 'add', rowCount: 2 })
  })

  it('7c. Update reports rows that do not exist yet with a mismatch count', async () => {
    const fx = await setupUomFixture('uom-update-mismatch')
    const csv = ['sku_code,uom,factor', 'KOPI-01,pak,6'].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'update')
    expect(preview.valid).toBe(false)
    expect(preview.modeMismatch).toEqual({ mode: 'update', rowCount: 1 })
  })

  it('rejects a SKU code that a spreadsheet turned into scientific notation', async () => {
    const fx = await setupUomFixture('uom-sci')
    const csv = ['sku_code,uom,factor', '4E+11,pak,6', '4E+11,pak,6'].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uom-sci.csv', 'add')
    expect(preview.errors).toEqual([
      { row: 2, column: 'sku_code', code: 'INVALID_FORMAT', messageKey: 'import.error.scientificNotation' },
      { row: 3, column: 'sku_code', code: 'INVALID_FORMAT', messageKey: 'import.error.scientificNotation' },
    ])
  })

  it('8. rejects unknown master UOM code with UNKNOWN_UOM', async () => {
    const fx = await setupUomFixture('uom-unknown')
    const csv = ['sku_code,uom,factor', 'KOPI-01,bal,20'].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'add')
    expect(preview.valid).toBe(false)
    expect(preview.errors[0]).toMatchObject({
      row: 2,
      column: 'uom',
      code: 'UNKNOWN_UOM',
      messageKey: 'import.error.unitMissing',
      params: { unit: 'bal' },
    })
  })

  it('9. flags duplicate (sku_code, uom) on BOTH rows with errorFile containing 2 rows', async () => {
    const fx = await setupUomFixture('uom-dup-row')
    const csv = [
      'sku_code,uom,factor',
      'KOPI-01,dus,12',
      'KOPI-01,dus,12',
    ].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'update')
    expect(preview.valid).toBe(false)
    expect(preview.errors).toHaveLength(2)
    expect(preview.errors.map((e) => e.row)).toEqual([2, 3])
    expect(preview.errors.every((e) => e.code === 'DUPLICATE_ROW')).toBe(true)
    expect(preview.errorFile?.rows).toHaveLength(2)
  })

  it('10. rejects barcode collision against another product in DB with DUPLICATE_BARCODE', async () => {
    const fx = await setupUomFixture('uom-dup-bc')
    await createProduct(fx.owner, {
      categoryId: fx.cat.id,
      code: 'TEH-01',
      name: 'Teh Celup',
      productType: 'RETAIL',
      baseUomId: fx.pcs.id,
    })

    const csv = [
      'sku_code,uom,factor,barcode',
      'TEH-01,dus,12,8991000000127',
    ].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'add')
    expect(preview.valid).toBe(false)
    expect(preview.errors[0]).toMatchObject({
      row: 2,
      column: 'barcode',
      code: 'DUPLICATE_BARCODE',
      messageKey: 'import.error.duplicateBarcode',
    })
  })

  it('11. revives soft-deleted sku_uom row with updated factor and barcodes', async () => {
    const fx = await setupUomFixture('uom-revive')
    await removeSkuUom(fx.owner, fx.dusSu.id)

    const csv = [
      'sku_code,uom,factor,barcode',
      'KOPI-01,dus,10,8991000000555',
    ].join('\n')

    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'add')
    expect(preview.valid).toBe(true)
    expect(preview.summary.sku_uom).toMatchObject({ create: 1 })

    const committed = await commitUomImport(fx.owner, preview.token!)
    expect(committed.versionBumped).toBe(true)

    const exportedCsv = await collectCsv(
      await openCatalogExport(fx.owner, { kind: 'uom', filter: {}, template: false }),
    )
    expect(exportedCsv).toContain('KOPI-01,dus,10,N,8991000000555,Kopi Sachet,')
  })

  it('12. denies UOM preview and commit without catalog.import permission (FORBIDDEN)', async () => {
    const fx = await setupUomFixture('uom-perm')
    const managerNoImport: CatalogActor = {
      ...fx.owner,
      permissions: new Set(['catalog.manage']),
    }

    await expect(
      previewUomImport(managerNoImport, 'sku_code,uom,factor\nKOPI-01,pak,6', 'uoms.csv', 'add'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(commitUomImport(managerNoImport, 'tok')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
  })

  it('13. turns a unique violation at commit into a "run preview again" error', async () => {
    const fx = await setupUomFixture('uom-race')
    const pakSu = await addSkuUom(fx.owner, { skuId: fx.sku1Id, uomId: fx.pak.id, conversionFactor: '6' })
    const csv = ['sku_code,uom,factor,is_base,barcode', 'KOPI-01,pak,6,N,8991009990001'].join('\n')
    const preview = await previewUomImport(fx.owner, csv, 'uoms.csv', 'update')
    expect(preview.valid).toBe(true)

    // Someone else adds a primary barcode to the same unit before the commit.
    await addBarcode(fx.owner, { skuUomId: pakSu.id, barcode: '8991009990002' })

    await expect(commitUomImport(fx.owner, preview.token!)).rejects.toThrow(/admin\.import\.dataChanged/)
  })
})
