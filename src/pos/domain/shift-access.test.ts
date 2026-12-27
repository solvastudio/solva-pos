import { describe, expect, it } from 'vitest'
import { canOpenDrawer, isOthersShift } from './shift-access'

describe('pos/domain/shift-access (BR-SHF-011)', () => {
  it('checks shift ownership', () => {
    expect(isOthersShift(null, 'a')).toBe(false)
    expect(isOthersShift({ opened_by: 'a' }, 'a')).toBe(false)
    expect(isOthersShift({ opened_by: 'a' }, 'b')).toBe(true)
  })

  it.each([
    { label: 'owner with drawer.open', shift: { opened_by: 'a' }, staffId: 'a', perms: ['drawer.open'], expected: true },
    { label: 'non-owner with drawer.open', shift: { opened_by: 'a' }, staffId: 'b', perms: ['drawer.open'], expected: false },
    {
      label: 'non-owner with drawer.open and screen.unlock_override',
      shift: { opened_by: 'a' },
      staffId: 'b',
      perms: ['drawer.open', 'screen.unlock_override'],
      expected: true,
    },
    { label: 'no open shift with drawer.open', shift: null, staffId: 'b', perms: ['drawer.open'], expected: true },
  ])('canOpenDrawer: $label', ({ shift, staffId, perms, expected }) => {
    expect(canOpenDrawer({ permissions: new Set(perms), shift, staffId })).toBe(expected)
  })
})
