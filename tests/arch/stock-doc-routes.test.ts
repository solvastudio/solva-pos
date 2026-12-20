import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { STOCK_DOC_TYPES, type StockDocTypeId } from '~/lib/admin-nav/stock-docs'

const ROOT = resolve(import.meta.dirname, '../..')
const DOCS_DIR = join(ROOT, 'src/routes/$tenant/admin/_authed/stock/documents')

// Route files each document type must have. Transfers have no edit page (a draft is sent or canceled
// from its detail page); suppliers have no detail page (list, new, and edit only).
const EXPECTED_FILES: Record<StockDocTypeId, readonly string[]> = {
  receipts: ['index.tsx', 'new.tsx', '$id/index.tsx', '$id/edit.tsx'],
  'gr-adjustments': ['index.tsx', 'new.tsx', '$id/index.tsx', '$id/edit.tsx'],
  'purchase-returns': ['index.tsx', 'new.tsx', '$id/index.tsx', '$id/edit.tsx'],
  'stock-adjustments': ['index.tsx', 'new.tsx', '$id/index.tsx', '$id/edit.tsx'],
  transfers: ['index.tsx', 'new.tsx', '$id/index.tsx'],
  stocktakes: ['index.tsx', 'new.tsx', '$id/index.tsx', '$id/edit.tsx'],
  'production-orders': ['index.tsx', 'new.tsx', '$id/index.tsx', '$id/edit.tsx'],
  'production-boms': ['index.tsx', 'new.tsx', '$id/edit.tsx'],
  suppliers: ['index.tsx', 'new.tsx', '$id/edit.tsx'],
}

function listFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? listFiles(join(dir, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`],
  )
}

describe('arch/stock-doc-routes', () => {
  it('has route files for every document type', () => {
    for (const type of STOCK_DOC_TYPES) {
      for (const file of EXPECTED_FILES[type.id]) {
        expect(existsSync(join(DOCS_DIR, type.id, file)), `${type.id}/${file}`).toBe(true)
      }
    }
  })

  it('has no route file that is not listed above', () => {
    const expected = new Set(
      STOCK_DOC_TYPES.flatMap((type) => EXPECTED_FILES[type.id].map((f) => `${type.id}/${f}`)),
    )
    expected.add('index.tsx')
    const actual = listFiles(DOCS_DIR).filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
    expect(actual.filter((f) => !expected.has(f)).sort()).toEqual([])
  })
})
