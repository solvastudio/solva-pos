import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  __clearImportPlansForTests,
  commitCatalogImport,
  createCategory,
  listProducts,
  openCatalogExport,
  previewCatalogImport,
} from '~/modules/catalog/public'
import { CATALOG_CSV_COLUMNS } from '~/modules/catalog/shared'
import { createPairingCode, createRegister, enrollDevice } from '~/modules/identity/public'
import { processPush } from '~/modules/sync/public'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { collectCsv } from '../helpers/collect-stream'
import { newTestId } from './helpers/fnb'
import { importCsv, setupCatalogCsvFixture } from './helpers/catalog-csv-fixture'
import { masterTx } from './helpers/master'

const HEADER = CATALOG_CSV_COLUMNS.join(',')

describe('catalog.csv tax_code export/import & guards (Phase 16)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
    resetLimitersForTests()
    __clearImportPlansForTests()
  })

  afterEach(() => {
    __clearImportPlansForTests()
  })

  afterAll(async () => {
    await closePools()
  })

  it('imports & exports tax_code, preserves empty cell on update, blocks new root categories under PPN_PB1, and enforces OUTLET_IN_OPERATION', async () => {
    const fx = await setupCatalogCsvFixture('csv-tax')

    // 1. Add with tax_code=PB1 -> stored and exported
    await importCsv(
      fx.owner,
      'catalog',
      [HEADER, 'Minuman,KP-1,Kopi,RETAIL,pcs,KP-1,,,10000,Y,Y,N,Y,Y,PB1'].join('\n'),
    )
    const prods1 = await listProducts(fx.owner)
    expect(prods1.find((p) => p.code === 'KP-1')?.taxCode).toBe('PB1')

    const exported = await openCatalogExport(fx.owner, { kind: 'catalog', filter: {}, template: false })
    const exportedCsv = await collectCsv(exported)
    expect(exportedCsv).toContain(',PB1')

    // 2. Update with empty tax_code keeps PB1; with PPN updates to PPN
    await importCsv(
      fx.owner,
      'catalog',
      [HEADER, 'Minuman,KP-1,Kopi,RETAIL,pcs,KP-1,,,10000,Y,Y,N,Y,Y,'].join('\n'),
      'update',
    )
    const prods2 = await listProducts(fx.owner)
    expect(prods2.find((p) => p.code === 'KP-1')?.taxCode).toBe('PB1')

    await importCsv(
      fx.owner,
      'catalog',
      [HEADER, 'Minuman,KP-1,Kopi,RETAIL,pcs,KP-1,,,10000,Y,Y,N,Y,Y,PPN'].join('\n'),
      'update',
    )
    const prods3 = await listProducts(fx.owner)
    expect(prods3.find((p) => p.code === 'KP-1')?.taxCode).toBe('PPN')

    // 3. PPN_PB1 outlet blocks new top-level category from CSV; existing root category succeeds
    const outletId = fx.outlets[0]!.id
    await masterTx(fx.tenantId, async (c, v) => {
      await c.query(
        `UPDATE outlet SET tax_profile = 'PPN_PB1', version = $1 WHERE id = $2::uuid`,
        [v, outletId],
      )
    })
    const existingRoot = await createCategory(fx.owner, { name: 'Makanan', taxCode: 'PB1' })
    expect(existingRoot.taxCode).toBe('PB1')

    const badRootPreview = await previewCatalogImport(
      fx.owner,
      [HEADER, 'KategoriBaru,KP-2,Teh,RETAIL,pcs,KP-2,,,5000,Y,Y,N,Y,Y,PPN'].join('\n'),
      'new-root.csv',
      'add',
    )
    expect(badRootPreview.valid).toBe(false)
    expect(badRootPreview.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          column: 'category',
          code: 'CATEGORY_TAX_REQUIRED',
          params: { category: 'KategoriBaru' },
        }),
      ]),
    )

    const okRootPreview = await previewCatalogImport(
      fx.owner,
      [HEADER, 'Makanan,KP-2,Soto,RETAIL,pcs,KP-2,,,15000,Y,Y,N,Y,Y,'].join('\n'),
      'existing-root.csv',
      'add',
    )
    expect(okRootPreview.valid).toBe(true)
    await createCategory(fx.owner, { name: 'Toko', taxCode: 'PPN' })
    await importCsv(
      fx.owner,
      'catalog',
      [HEADER, 'Makanan,KP-3,Bakso,RETAIL,pcs,KP-3,,,15000,Y,Y,N,Y,Y,'].join('\n'),
    )

    // 4. Open shift -> changing tax_code rejects with OUTLET_IN_OPERATION, changing name only succeeds
    const reg = await createRegister(fx.idActor, {
      outletId,
      code: 'CAS1',
      name: 'Cashier 1',
      registerType: 'CASHIER',
      invoicePrefix: 'CAS1',
    })
    const pair = await createPairingCode(fx.idActor, reg.id)
    const dev = await enrollDevice({ slug: fx.slug, code: pair.code, device_name: 'Dev 1' }, '127.0.0.1', {
      minDelayMs: 0,
    })
    const shiftPush = await processPush(
      {
        tenantId: fx.tenantId,
        outletId,
        registerId: reg.id,
        deviceId: dev.device_id,
        registerType: 'CASHIER',
      },
      {
        sent_at_device: '2026-11-20T08:00:00.000Z',
        clock_offset_ms: 0,
        commands: [
          {
            id: newTestId(),
            type: 'OpenShift',
            schema_version: 2,
            device_seq: 1,
            created_at_device: '2026-11-20T08:00:00.000Z',
            depends_on: [],
            payload: {
              shift: {
                id: newTestId(),
                created_by: fx.owner.appUserId,
                created_at_device: '2026-11-20T08:00:00.000Z',
                clock_offset_ms: 0,
                occurred_at: '2026-11-20T08:00:00.000Z',
                business_date: '2026-11-20',
                opening_cash: 100_000,
              },
            },
          },
        ],
      },
      { schemaVersion: 2, appVersion: 'v1.6.0', syncProtocol: 1, requestRef: `req-${newTestId()}` },
    )
    expect(shiftPush.results[0]!.outcome).toBe('ACK')

    await expect(
      previewCatalogImport(
        fx.owner,
        [HEADER, 'Minuman,KP-1,Kopi,RETAIL,pcs,KP-1,,,10000,Y,Y,N,Y,Y,PB1'].join('\n'),
        'tax-change.csv',
        'update',
      ),
    ).rejects.toMatchObject({ code: 'OUTLET_IN_OPERATION' })

    // Moving a product without its own tax code to another category changes its tax too
    await expect(
      previewCatalogImport(
        fx.owner,
        [HEADER, 'Toko,KP-3,Bakso,RETAIL,pcs,KP-3,,,15000,Y,Y,N,Y,Y,'].join('\n'),
        'category-move.csv',
        'update',
      ),
    ).rejects.toMatchObject({ code: 'OUTLET_IN_OPERATION' })

    const nameOnlyPreview = await previewCatalogImport(
      fx.owner,
      [HEADER, 'Minuman,KP-1,Kopi Tubruk,RETAIL,pcs,KP-1,,,10000,Y,Y,N,Y,Y,'].join('\n'),
      'name-only.csv',
      'update',
    )
    expect(nameOnlyPreview.valid).toBe(true)
    const committed = await commitCatalogImport(fx.owner, nameOnlyPreview.token!)
    expect(committed.updated.product).toBe(1)
  })
})
