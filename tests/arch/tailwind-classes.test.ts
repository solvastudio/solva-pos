import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative, resolve } from 'node:path'
import { __unstable__loadDesignSystem } from 'tailwindcss'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')

/** Class names that usually carry a colour. One that Tailwind does not know renders no style at all. */
const COLOUR_CLASS =
  /^(?:[a-z0-9-]+(?:\[[^\]]*\])?:)*!?(?:bg|text|border|ring|fill|stroke|outline|divide|caret|decoration|placeholder)-[a-z0-9-]+(?:\/\d+)?$/

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name)
    if (e.isDirectory()) return sourceFiles(full)
    return full.endsWith('.tsx') && !full.endsWith('.test.tsx') ? [full] : []
  })
}

/** Tailwind's own stylesheet plus the project tokens and utilities, without the @import lines. */
function projectCss(): string {
  const tailwind = createRequire(import.meta.url).resolve('tailwindcss/index.css')
  return [tailwind, join(ROOT, 'src/styles/tokens.css'), join(ROOT, 'src/styles/app.css')]
    .map((file) => readFileSync(file, 'utf8').replace(/^@import .*$/gm, ''))
    .join('\n')
}

describe('arch/tailwind-classes', () => {
  it('every colour class used in a component exists in the theme', async () => {
    const used = new Map<string, string>()
    for (const file of sourceFiles(join(ROOT, 'src'))) {
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .forEach((line, index) => {
          if (/^\s*(\/\/|\/\*|\*)/.test(line)) return
          for (const word of line.split(/[\s"'`{}]+/)) {
            if (COLOUR_CLASS.test(word)) used.set(word, `${relative(ROOT, file).replace(/\\/g, '/')}:${index + 1}`)
          }
        })
    }
    const designSystem = await __unstable__loadDesignSystem(projectCss(), { base: ROOT })
    const names = [...used.keys()]
    const css = designSystem.candidatesToCss(names)
    const unknown = names.filter((_, i) => css[i] === null).map((n) => `${n} (${used.get(n)})`)

    expect(names.length).toBeGreaterThan(50)
    expect(unknown.sort()).toEqual([])
  })
})
