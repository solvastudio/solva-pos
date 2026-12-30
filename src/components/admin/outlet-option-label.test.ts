import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import { outletOptionLabel } from './outlet-option-label'

const fakeT = ((key: string, opts?: { name?: string }) =>
  `${key}:${opts?.name ?? ''}`) as unknown as TFunction

describe('outletOptionLabel', () => {
  it('marks inactive outlets using the i18n key', () => {
    expect(outletOptionLabel(fakeT, 'Cabang A', false)).toBe(
      'admin.settings.outlet.inactiveOption:Cabang A',
    )
  })

  it('leaves active and unknown outlets unchanged', () => {
    expect(outletOptionLabel(fakeT, 'Cabang B', true)).toBe('Cabang B')
    expect(outletOptionLabel(fakeT, 'Cabang C', undefined)).toBe('Cabang C')
  })
})
