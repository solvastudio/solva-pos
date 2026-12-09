import { describe, expect, it } from 'vitest'
import { defaultTab, resolveTab } from '~/lib/admin-nav/tabs'
import { buildTablesTabRules } from './tables-tabs'

describe('tables tabs', () => {
  it('always defaults to master', () => {
    expect(defaultTab(buildTablesTabRules([]))).toBe('master')
    expect(defaultTab(buildTablesTabRules(['report.view']))).toBe('master')
  })

  it('shows bills to a member with report.view', () => {
    expect(resolveTab(buildTablesTabRules(['report.view']), 'bills')).toEqual({
      kind: 'show',
      tab: 'bills',
    })
  })

  it('forbids bills without report.view', () => {
    expect(resolveTab(buildTablesTabRules(['catalog.manage']), 'bills')).toEqual({
      kind: 'forbidden',
    })
  })
})
