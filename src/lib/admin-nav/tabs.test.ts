import { isRedirect } from '@tanstack/react-router'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  defaultTab,
  resolveTab,
  tabGuard,
  tabSearchShape,
  tabSearchValue,
  type TabRule,
} from './tabs'

function thrown(fn: () => void): unknown {
  try {
    fn()
  } catch (error) {
    return error
  }
  return undefined
}

function redirectTarget(error: unknown): string | null {
  const withOptions = error as { options?: { href?: string } }
  return withOptions.options?.href ?? (error as Response).headers?.get('Location') ?? null
}

const IDS = ['attention', 'gaps', 'flags'] as const
type Id = (typeof IDS)[number]

const ALL: readonly TabRule<Id>[] = [{ id: 'attention' }, { id: 'gaps' }, { id: 'flags' }]
const NO_ATTENTION: readonly TabRule<Id>[] = [
  { id: 'attention', allowed: false },
  { id: 'gaps' },
  { id: 'flags' },
]

describe('tabSearchShape', () => {
  const schema = z.object(tabSearchShape(IDS))

  it('accepts a known tab', () => {
    expect(schema.parse({ tab: 'gaps' })).toEqual({ tab: 'gaps' })
  })

  it('turns unknown values into undefined', () => {
    expect(schema.parse({ tab: 'nope' })).toEqual({ tab: undefined })
    expect(schema.parse({ tab: 5 })).toEqual({ tab: undefined })
    expect(schema.parse({})).toEqual({ tab: undefined })
  })
})

describe('defaultTab', () => {
  it('is the first tab in order', () => {
    expect(defaultTab(ALL)).toBe('attention')
  })

  it('skips tabs the member may not open', () => {
    expect(defaultTab(NO_ATTENTION)).toBe('gaps')
  })

  it('skips tabs that do not apply', () => {
    expect(defaultTab([{ id: 'attention', applicable: false }, { id: 'gaps' }])).toBe('gaps')
  })

  it('is null when nothing is available', () => {
    expect(defaultTab([{ id: 'attention', allowed: false }])).toBeNull()
  })
})

describe('resolveTab', () => {
  it('shows the default tab when none is requested', () => {
    expect(resolveTab(ALL, undefined)).toEqual({ kind: 'show', tab: 'attention' })
    expect(resolveTab(NO_ATTENTION, undefined)).toEqual({ kind: 'show', tab: 'gaps' })
  })

  it('shows a requested tab that is allowed and applicable', () => {
    expect(resolveTab(ALL, 'flags')).toEqual({ kind: 'show', tab: 'flags' })
  })

  it('reports forbidden for a tab the member may not open', () => {
    expect(resolveTab(NO_ATTENTION, 'attention')).toEqual({ kind: 'forbidden' })
  })

  it('reports forbidden for a tab that is not in the rules', () => {
    expect(resolveTab([{ id: 'gaps' }], 'flags')).toEqual({ kind: 'forbidden' })
  })

  it('falls back to the default when the tab does not apply', () => {
    const rules: readonly TabRule<Id>[] = [
      { id: 'attention' },
      { id: 'gaps', applicable: false },
    ]
    expect(resolveTab(rules, 'gaps')).toEqual({ kind: 'fallback', tab: 'attention' })
  })

  it('reports forbidden when no tab is available at all', () => {
    expect(resolveTab([{ id: 'attention', allowed: false }], undefined)).toEqual({
      kind: 'forbidden',
    })
  })
})

describe('tabSearchValue', () => {
  it('omits the default tab', () => {
    expect(tabSearchValue(ALL, 'attention')).toBeUndefined()
  })

  it('keeps a non-default tab', () => {
    expect(tabSearchValue(ALL, 'gaps')).toBe('gaps')
  })

  it('uses the permission-based default', () => {
    expect(tabSearchValue(NO_ATTENTION, 'gaps')).toBeUndefined()
    expect(tabSearchValue(NO_ATTENTION, 'flags')).toBe('flags')
  })
})

describe('tabGuard', () => {
  const guard = tabGuard<Id>('attention', (permissions) => [
    { id: 'attention', allowed: permissions.includes('user.manage') },
    { id: 'gaps' },
    { id: 'flags' },
  ])
  const base = {
    params: { tenant: 'acme' },
    context: { session: { permissions: ['gap.annotate' as const] } },
  }

  it('does not throw for an allowed or missing tab', () => {
    expect(() => guard({ ...base, search: {} })).not.toThrow()
    expect(() => guard({ ...base, search: { tab: 'gaps' } })).not.toThrow()
  })

  it('redirects to the access denied page for a forbidden tab', () => {
    const error = thrown(() => guard({ ...base, search: { tab: 'attention' } }))
    expect(isRedirect(error)).toBe(true)
    expect(redirectTarget(error)).toBe('/acme/admin/forbidden?from=attention')
  })
})
