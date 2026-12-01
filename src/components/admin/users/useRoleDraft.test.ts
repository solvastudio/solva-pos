// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { RoleMatrixView } from '~/modules/identity/shared'
import { useRoleDraft } from './useRoleDraft'

const ROLE = {
  id: 'r-1',
  code: 'KEPALA_DAPUR',
  name: 'Kepala Dapur',
  isSystem: false,
  discountLimitPct: 0,
  permissions: ['bill.edit', 'bill.handover'],
  memberCount: 0,
  heldByActor: false,
  version: 1,
} as unknown as RoleMatrixView

describe('useRoleDraft', () => {
  it('keeps permissions the editor does not show when another permission is toggled', () => {
    const { result } = renderHook(() => useRoleDraft(ROLE))

    act(() => result.current.togglePermission('sale.create', true))

    const sent = result.current.changes.permissions ?? []
    expect([...sent].sort()).toEqual(['bill.edit', 'bill.handover', 'sale.create'])
  })

  it('sends no permission list when only the name changes', () => {
    const { result } = renderHook(() => useRoleDraft(ROLE))

    act(() => result.current.setName('Kepala Dapur Baru'))

    expect(result.current.changes).toEqual({ name: 'Kepala Dapur Baru' })
  })
})
