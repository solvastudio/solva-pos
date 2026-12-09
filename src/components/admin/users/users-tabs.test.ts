import { describe, expect, it } from 'vitest'
import { defaultTab, resolveTab } from '~/lib/admin-nav/tabs'
import { USERS_TAB_IDS, USERS_TAB_RULES, USERS_TAB_TITLE_KEYS } from './users-tabs'

describe('users tabs', () => {
  it('defaults to the users tab', () => {
    expect(defaultTab(USERS_TAB_RULES)).toBe('users')
  })

  it('shows every requested tab', () => {
    for (const id of USERS_TAB_IDS) {
      expect(resolveTab(USERS_TAB_RULES, id)).toEqual({ kind: 'show', tab: id })
    }
  })

  it('has a title key for every tab', () => {
    expect(Object.keys(USERS_TAB_TITLE_KEYS).sort()).toEqual([...USERS_TAB_IDS].sort())
  })
})
