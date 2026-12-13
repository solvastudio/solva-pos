import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { is } from 'drizzle-orm'
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import enAdmin from '~/i18n/locales/en.admin.json'
import idAdmin from '~/i18n/locales/id.admin.json'
import { AUDIT_ACTIONS } from '~/modules/audit/domain/actions'
import { AUDIT_COVERAGE } from '~/modules/audit/domain/coverage'
import { AUDIT_ENTITIES } from '~/modules/audit/domain/entity-catalog'
import { assertNoSensitive } from '~/modules/audit/domain/redaction'
import { CATALOG_AUDIT_SPECS } from '~/modules/catalog/server/audit-specs'
import { IDENTITY_AUDIT_SPECS } from '~/modules/identity/server/audit-specs'
import { INVENTORY_AUDIT_SPECS } from '~/modules/inventory/server/audit-specs'

const ROOT = resolve(import.meta.dirname, '../..')

// Known limitation: this is a file-level heuristic checking that any service module calling
// `writeMaster(` also imports/calls an audit writer or is explicitly listed below as exempt;
// it does not prove every individual branch inside a file calls appendAudit.
const WRITE_MASTER_WITHOUT_AUDIT: Readonly<Record<string, string>> = {
  'src/modules/identity/server/member-cleanup.ts':
    'scheduled cleanup job that purges settled codes and orphan pending profiles',
  'src/modules/identity/server/membership.service.ts':
    'updates personal UI preferred_locale preference only, not business master data',
  'src/modules/identity/server/owner-permission-backfill.ts':
    'system job that re-grants catalog permissions to OWNER',
}

type ColumnDecision = string | { readonly skip: string }

/** Stamp columns every master or server table carries; never part of an audit snapshot. */
const TECHNICAL_COLUMNS: ReadonlySet<string> = new Set([
  'id',
  'tenant_id',
  'version',
  'created_at',
  'updated_at',
  'created_by',
  'updated_by',
  'deleted_at',
])

/**
 * For every table audited through the generic engine: each business column maps to the snapshot
 * field that tracks it, or is skipped with a reason. A new column therefore fails this test until
 * someone decides how it is audited.
 */
const AUDIT_COLUMN_MAP: Readonly<
  Record<string, { readonly entityType: string; readonly columns: Readonly<Record<string, ColumnDecision>> }>
> = {
  product: {
    entityType: 'product',
    columns: {
      category_id: 'category',
      code: 'code',
      name: 'name',
      product_type: 'productType',
      has_variants: 'hasVariants',
      base_uom_id: 'baseUom',
      track_stock: 'trackStock',
      taxable: 'taxable',
      tax_code: 'taxCode',
      is_active: 'isActive',
      is_open_price: 'isOpenPrice',
      is_sellable: 'isSellable',
      sort_order: { skip: 'cosmetic display order, not business data' },
    },
  },
  sku: {
    entityType: 'sku',
    columns: {
      product_id: { skip: 'immutable parent, already the root of the entry' },
      sku_code: 'skuCode',
      variant_label: 'variantLabel',
      is_default: 'isDefault',
      is_active: 'isActive',
      sort_order: { skip: 'cosmetic display order, not business data' },
    },
  },
  sku_uom: {
    entityType: 'sku_uom',
    columns: {
      sku_id: { skip: 'immutable parent, already the root of the entry' },
      uom_id: 'uom',
      conversion_factor: 'conversionFactor',
      is_base: 'isBase',
    },
  },
  sku_uom_barcode: {
    entityType: 'sku_uom_barcode',
    columns: {
      sku_uom_id: { skip: 'immutable parent, already the root of the entry' },
      barcode: 'barcode',
      barcode_key: { skip: 'derived from barcode by the shared normalizer' },
      is_primary: 'isPrimary',
      sort_order: { skip: 'cosmetic display order, not business data' },
    },
  },
  uom: {
    entityType: 'uom',
    columns: { code: 'code', name: 'name', allow_fraction: 'allowFraction' },
  },
  category: {
    entityType: 'category',
    columns: {
      parent_id: 'parent',
      name: 'name',
      tax_code: 'taxCode',
      sort_order: { skip: 'cosmetic display order, not business data' },
    },
  },
  supplier: {
    entityType: 'supplier',
    columns: {
      name: 'name',
      contact: 'contact',
      is_pkp: 'isPkp',
      is_system: { skip: 'immutable system supplier flag, not edited by users' },
    },
  },
  legal_entity: {
    entityType: 'legal_entity',
    columns: {
      name: 'name',
      npwp: 'npwp',
      is_pkp: 'isPkp',
      pkp_since: 'pkpSince',
      address: 'address',
    },
  },
  outlet: {
    entityType: 'outlet',
    columns: {
      legal_entity_id: 'legalEntity',
      code: 'code',
      name: 'name',
      address: 'address',
      phone: 'contactNumber',
      timezone: 'timezone',
      day_cutoff_time: 'dayCutoffTime',
      cash_rounding_unit: 'cashRoundingUnit',
      price_tax_mode: 'priceTaxMode',
      tax_profile: 'taxProfile',
      service_charge_enabled: 'serviceChargeEnabled',
      service_charge_rate: 'serviceChargeRate',
      service_charge_taxable: 'serviceChargeTaxable',
      inventory_enabled_at: { skip: 'audited by the inventory activation event outlet.changed' },
      is_active: 'isActive',
    },
  },
  outlet_receipt_setting: {
    entityType: 'outlet_receipt_setting',
    columns: {
      outlet_id: { skip: 'immutable parent, already the root of the entry' },
      receipt_locale: 'receiptLocale',
      header_text: 'header',
      footer_text: 'footer',
      logo_object_key: { skip: 'audited by the logo upload event outlet.changed' },
      logo_sha256: { skip: 'audited by the logo upload event outlet.changed' },
    },
  },
  payment_method: {
    entityType: 'payment_method',
    columns: {
      code: 'code',
      name: 'name',
      kind: 'kind',
      requires_reference: 'requiresReference',
      sort_order: 'sortOrder',
      is_active: 'isActive',
    },
  },
}

function findModuleSchemaFiles(baseDir: string): string[] {
  const modulesDir = join(baseDir, 'src', 'modules')
  if (!existsSync(modulesDir)) return []
  const out: string[] = []
  for (const mod of readdirSync(modulesDir)) {
    const serverDir = join(modulesDir, mod, 'server')
    if (!existsSync(serverDir)) continue
    for (const file of readdirSync(serverDir)) {
      if (file.endsWith('.ts') && !file.endsWith('.test.ts') && /schema/.test(file)) {
        out.push(join(serverDir, file))
      }
    }
  }
  return out
}

async function discoverMasterTables(baseDir: string): Promise<Set<string>> {
  const tables = new Set<string>()
  for (const filePath of findModuleSchemaFiles(baseDir)) {
    const mod = (await import(pathToFileURL(filePath).href)) as Record<string, unknown>
    for (const val of Object.values(mod)) {
      if (is(val, PgTable)) {
        const cfg = getTableConfig(val)
        if (cfg.columns.some((c) => c.name === 'version')) {
          tables.add(cfg.name)
        }
      }
    }
  }
  return tables
}

async function discoverAllTables(baseDir: string): Promise<Map<string, readonly string[]>> {
  const tables = new Map<string, readonly string[]>()
  for (const filePath of findModuleSchemaFiles(baseDir)) {
    const mod = (await import(pathToFileURL(filePath).href)) as Record<string, unknown>
    for (const val of Object.values(mod)) {
      if (is(val, PgTable)) {
        const cfg = getTableConfig(val)
        tables.set(
          cfg.name,
          cfg.columns.map((c) => c.name),
        )
      }
    }
  }
  return tables
}

function collectModuleServerTsFiles(baseDir: string): string[] {
  const modulesDir = join(baseDir, 'src', 'modules')
  if (!existsSync(modulesDir)) return []
  const out: string[] = []
  function walk(dir: string) {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      const st = statSync(full)
      if (st.isDirectory()) walk(full)
      else if (full.endsWith('.ts') && !full.endsWith('.test.ts') && !full.endsWith('.d.ts')) {
        out.push(full)
      }
    }
  }
  for (const mod of readdirSync(modulesDir)) {
    const serverDir = join(modulesDir, mod, 'server')
    if (existsSync(serverDir)) walk(serverDir)
  }
  return out
}

function hasFieldKey(dict: Record<string, unknown>, entityType: string, field: string): boolean {
  const audit = (dict.admin as Record<string, unknown> | undefined)?.audit as
    | Record<string, unknown>
    | undefined
  const fields = audit?.field as Record<string, Record<string, unknown> | undefined> | undefined
  return typeof fields?.[entityType]?.[field] === 'string'
}

function hasEntityKey(dict: Record<string, unknown>, entityType: string): boolean {
  const audit = (dict.admin as Record<string, unknown> | undefined)?.audit as
    | Record<string, unknown>
    | undefined
  const entities = audit?.entity as Record<string, unknown> | undefined
  return typeof entities?.[entityType] === 'string'
}

describe('architecture audit coverage guard (BR-AUD-004)', () => {
  const allSpecs = [...CATALOG_AUDIT_SPECS, ...IDENTITY_AUDIT_SPECS, ...INVENTORY_AUDIT_SPECS]

  it('1 & 2. registers every table carrying a version column and rejects stale entries', async () => {
    const tables = await discoverMasterTables(ROOT)
    const missing = [...tables].filter((t) => !(t in AUDIT_COVERAGE)).sort()
    expect(missing, `Unregistered master tables: ${missing.join(', ')}`).toEqual([])

    const stale = Object.keys(AUDIT_COVERAGE)
      .filter((t) => !tables.has(t))
      .sort()
    expect(stale, `Stale coverage entries: ${stale.join(', ')}`).toEqual([])
  })

  it('3, 4 & 5. validates engine specs, semantic actions, and full AUDIT_ENTITIES coverage', () => {
    const actionSet = new Set<string>(AUDIT_ACTIONS)
    const specByEntity = new Map<string, (typeof allSpecs)[number]>()
    for (const spec of allSpecs) {
      expect(specByEntity.has(spec.entityType), `Duplicate spec for ${spec.entityType}`).toBe(false)
      specByEntity.set(spec.entityType, spec)
    }

    for (const [table, cov] of Object.entries(AUDIT_COVERAGE)) {
      if (cov.kind === 'engine') {
        expect(
          AUDIT_ENTITIES.some((e) => e.type === cov.entityType),
          `Unknown entityType ${cov.entityType} on ${table}`,
        ).toBe(true)
        expect(specByEntity.has(cov.entityType), `Missing spec for ${cov.entityType}`).toBe(true)
      } else if (cov.kind === 'semantic') {
        expect(cov.actions.length, `Empty semantic actions on ${table}`).toBeGreaterThan(0)
        for (const action of cov.actions) {
          expect(actionSet.has(action), `Unknown action ${action} on ${table}`).toBe(true)
        }
      }
    }

    for (const ent of AUDIT_ENTITIES) {
      expect(specByEntity.has(ent.type), `Entity ${ent.type} missing AuditEntitySpec`).toBe(true)
    }
  })

  it('6. verifies i18n labels and redaction-safe field names for every spec', () => {
    for (const spec of allSpecs) {
      // The audit writer rejects keys such as "phone" inside the business transaction, which would
      // make every save of that entity fail; catch a bad field name here instead.
      expect(
        () => assertNoSensitive(Object.fromEntries(spec.fields.map((f) => [f, null]))),
        `${spec.entityType} has a field name the audit writer rejects`,
      ).not.toThrow()
      expect(hasEntityKey(idAdmin, spec.entityType), `id missing entity.${spec.entityType}`).toBe(
        true,
      )
      expect(hasEntityKey(enAdmin, spec.entityType), `en missing entity.${spec.entityType}`).toBe(
        true,
      )
      for (const field of spec.fields) {
        expect(
          hasFieldKey(idAdmin, spec.entityType, field),
          `id missing field.${spec.entityType}.${field}`,
        ).toBe(true)
        expect(
          hasFieldKey(enAdmin, spec.entityType, field),
          `en missing field.${spec.entityType}.${field}`,
        ).toBe(true)
      }
    }
  })

  it('8. maps every business column of an engine-audited table to a tracked field or an explicit skip', async () => {
    const tables = await discoverAllTables(ROOT)
    const specByEntity = new Map<string, (typeof allSpecs)[number]>(
      allSpecs.map((s) => [s.entityType, s]),
    )
    const problems: string[] = []

    for (const [table, cov] of Object.entries(AUDIT_COVERAGE)) {
      if (cov.kind === 'engine' && !(table in AUDIT_COLUMN_MAP)) {
        problems.push(`${table}: engine-audited table has no entry in AUDIT_COLUMN_MAP`)
      }
    }

    for (const [table, decision] of Object.entries(AUDIT_COLUMN_MAP)) {
      const dbColumns = tables.get(table)
      if (!dbColumns) {
        problems.push(`${table}: table not found in any module schema`)
        continue
      }
      const spec = specByEntity.get(decision.entityType)
      if (!spec) {
        problems.push(`${table}: no audit spec for entity ${decision.entityType}`)
        continue
      }
      const business = dbColumns.filter((c) => !TECHNICAL_COLUMNS.has(c))
      for (const column of business) {
        if (!(column in decision.columns)) {
          problems.push(`${table}.${column}: neither tracked nor skipped`)
        }
      }
      for (const [column, how] of Object.entries(decision.columns)) {
        if (!business.includes(column)) {
          problems.push(`${table}.${column}: listed but the column does not exist`)
        } else if (typeof how === 'string') {
          if (!spec.fields.includes(how)) {
            problems.push(`${table}.${column}: field "${how}" is not in the ${spec.entityType} spec`)
          }
        } else if (how.skip.trim().length === 0) {
          problems.push(`${table}.${column}: skip needs a reason`)
        }
      }
    }

    expect(problems, problems.join('\n')).toEqual([])
  })

  it('7. ensures module server files calling writeMaster( also write audit entries or are exempt', () => {
    const violations: string[] = []
    for (const file of collectModuleServerTsFiles(ROOT)) {
      const src = readFileSync(file, 'utf8')
      if (!src.includes('writeMaster(')) continue
      const rel = relative(ROOT, file).replace(/\\/g, '/')
      if (
        src.includes('appendAudit') ||
        src.includes('appendAuditBatch') ||
        src.includes('buildEntityChangeEntry') ||
        src.includes('auditInventoryEvent') ||
        rel in WRITE_MASTER_WITHOUT_AUDIT
      ) {
        continue
      }
      violations.push(rel)
    }
    expect(violations, `Files calling writeMaster without audit: ${violations.join(', ')}`).toEqual(
      [],
    )
  })
})
