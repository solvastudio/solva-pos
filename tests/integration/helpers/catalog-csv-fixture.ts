import { webcrypto } from 'node:crypto'
import { createIdGenerator } from '~/lib/kernel'
import {
  type CatalogActor,
  commitAvailabilityImport,
  commitCatalogImport,
  commitPriceImport,
  commitRecipeImport,
  commitUomImport,
  createUom,
  openCatalogExport,
  previewAvailabilityImport,
  previewCatalogImport,
  previewPriceImport,
  previewRecipeImport,
  previewUomImport,
} from '~/modules/catalog/public'
import type {
  CommitImportResult,
  CsvKind,
  ImportMode,
  ImportReport,
} from '~/modules/catalog/shared'
import {
  createLegalEntity,
  createOutlet,
  createTenant,
  getTenantAuthMetadataBySlug,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
import { collectCsv } from '../../helpers/collect-stream'
import { uniqueSlug } from './tenants'

const testIdGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const fixtureOp = { platformUserId: testIdGen.newId(), email: 'op-csv-fx@example.test' }

export interface CatalogCsvFixture {
  tenantId: string
  slug: string
  owner: CatalogActor
  idActor: IdentityAuthActor
  outlets: Array<{ id: string; code: string; name: string }>
  uoms: Record<'pcs' | 'dus' | 'pak', { id: string; code: string }>
}

export async function setupCatalogCsvFixture(
  prefix: string,
  outletNames: readonly string[] = ['Kuta, Bali', 'Café Ubud', 'Sanur'],
): Promise<CatalogCsvFixture> {
  const slug = uniqueSlug(prefix)
  const created = await createTenant(fixtureOp, {
    name: `CsvFx ${slug}`,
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
  const owner: CatalogActor = {
    tenantId: created.tenantId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(['catalog.view', 'catalog.manage', 'catalog.import', 'catalog.export']),
    outletIds: null,
  }

  const le = await createLegalEntity(idActor, { name: `PT ${slug}`, isPkp: false })
  const outlets: CatalogCsvFixture['outlets'] = []
  for (let i = 0; i < outletNames.length; i += 1) {
    const code = `O${i + 1}`
    const o = await createOutlet(idActor, {
      legalEntityId: le.id,
      code,
      name: outletNames[i]!,
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'INCLUSIVE',
    })
    outlets.push({ id: o.id, code: o.code, name: o.name })
  }

  const pcs = await createUom(owner, { code: 'pcs', name: 'Pieces' })
  const dus = await createUom(owner, { code: 'dus', name: 'Dus' })
  const pak = await createUom(owner, { code: 'pak', name: 'Pak' })

  return {
    tenantId: created.tenantId,
    slug,
    owner,
    idActor,
    outlets,
    uoms: {
      pcs: { id: pcs.id, code: pcs.code },
      dus: { id: dus.id, code: dus.code },
      pak: { id: pak.id, code: pak.code },
    },
  }
}

export async function previewCsvByKind(
  actor: CatalogActor,
  kind: CsvKind,
  csvText: string,
  mode: ImportMode = 'add',
): Promise<ImportReport> {
  switch (kind) {
    case 'catalog':
      return previewCatalogImport(actor, csvText, `${kind}.csv`, mode)
    case 'uom':
      return previewUomImport(actor, csvText, `${kind}.csv`, mode)
    case 'price':
      return previewPriceImport(actor, csvText, `${kind}.csv`)
    case 'availability':
      return previewAvailabilityImport(actor, csvText, `${kind}.csv`)
    case 'recipe':
      return previewRecipeImport(actor, csvText, `${kind}.csv`, mode)
  }
}

export async function commitCsvByKind(
  actor: CatalogActor,
  kind: CsvKind,
  token: string,
): Promise<CommitImportResult> {
  switch (kind) {
    case 'catalog':
      return commitCatalogImport(actor, token)
    case 'uom':
      return commitUomImport(actor, token)
    case 'price':
      return commitPriceImport(actor, token)
    case 'availability':
      return commitAvailabilityImport(actor, token)
    case 'recipe':
      return commitRecipeImport(actor, token)
  }
}

/** Runs preview + commit; fails the test with the report when preview is invalid. */
export async function importCsv(
  actor: CatalogActor,
  kind: CsvKind,
  csvText: string,
  mode: ImportMode = 'add',
): Promise<{ report: ImportReport; result: CommitImportResult }> {
  const report = await previewCsvByKind(actor, kind, csvText, mode)
  if (!report.valid || !report.token) {
    throw new Error(`Preview failed for ${kind}: ${JSON.stringify(report.errors.slice(0, 10))}`)
  }
  const result = await commitCsvByKind(actor, kind, report.token)
  return { report, result }
}

/** Exports one kind for the whole catalog and returns the CSV text without BOM. */
export async function exportCsv(actor: CatalogActor, kind: CsvKind): Promise<string> {
  return collectCsv(await openCatalogExport(actor, { kind, filter: {}, template: false }))
}
