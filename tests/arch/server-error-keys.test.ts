import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')

/** Message keys the server sends to the admin UI, e.g. new AppError('VALIDATION_FAILED', 'admin.catalog.x'). */
const KEY_RE = /'(admin\.[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+)'/g

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name)
    if (e.isDirectory()) return sourceFiles(full)
    return full.endsWith('.ts') && !full.endsWith('.test.ts') ? [full] : []
  })
}

function localeKeys(locale: 'id' | 'en'): Set<string> {
  const keys = new Set<string>()
  const walk = (node: unknown, prefix: string): void => {
    if (typeof node !== 'object' || node === null) {
      keys.add(prefix)
      // i18next plural forms are looked up by the base key.
      keys.add(prefix.replace(/_(one|other)$/, ''))
      return
    }
    for (const [name, child] of Object.entries(node)) walk(child, prefix ? `${prefix}.${name}` : name)
  }
  walk(JSON.parse(readFileSync(join(ROOT, `src/i18n/locales/${locale}.admin.json`), 'utf8')), '')
  return keys
}

describe('arch/server-error-keys', () => {
  const used = [...sourceFiles(join(ROOT, 'src/modules')), ...sourceFiles(join(ROOT, 'src/functions'))]
    // `domain` too: its errors carry keys that the server passes on (e.g. VariantLimitError).
    .filter((file) => /[\\/](server|domain|functions)[\\/]/.test(file))
    .flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(KEY_RE)].map((m) => ({
        key: m[1]!,
        file: relative(ROOT, file).replace(/\\/g, '/'),
      })),
    )

  it.each(['id', 'en'] as const)('every admin message key used by the server exists in %s', (locale) => {
    const known = localeKeys(locale)
    const missing = used.filter((u) => !known.has(u.key)).map((u) => `${u.key} (${u.file})`)
    expect([...new Set(missing)].sort()).toEqual([])
  })

  it('actually finds keys to check', () => {
    expect(used.length).toBeGreaterThan(50)
  })
})
