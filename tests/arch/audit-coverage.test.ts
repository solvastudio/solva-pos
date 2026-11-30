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

  it('6. verifies id and en i18n entity and field labels for every spec', () => {
    for (const spec of allSpecs) {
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
