import { describe, expect, it } from 'vitest'
import { ROLE_DEFAULTS } from '~/modules/identity/domain/default-roles'
import { deniedRedirect, ownerRedirect, pagePermitted } from './permissions'
import type { StaffSessionContext } from './session'

function staffOf(permissions: readonly string[]): StaffSessionContext {
  return {
    staffId: 's1',
    displayName: 'Staf',
    roleCodes: [],
    permissions: new Set(permissions) as StaffSessionContext['permissions'],
    discountLimitPct: 0,
    outletIds: null,
  }
}

const role = (code: string) => staffOf(ROLE_DEFAULTS.find((r) => r.code === code)!.permissions)

const cashierRegister = { isWaiter: false, fnbEnabled: async () => true }

describe('pos/session/permissions page gate (BR-AUT-009)', () => {
  it('lets a cashier sell, pay and run a shift, but nobody without the permission', () => {
    for (const path of ['/toko/pos/sell', '/toko/pos/pay', '/toko/pos/shift/open', '/pos/shift']) {
      expect(pagePermitted(path, role('CASHIER'))).toBe(true)
      for (const code of ['WAITER', 'WAREHOUSE', 'ACCOUNTANT']) {
        expect(pagePermitted(path, role(code))).toBe(false)
      }
    }
  })

  it('opens the bill pages only to staff with a bill permission', () => {
    expect(pagePermitted('/toko/pos/tables', role('WAITER'))).toBe(true)
    expect(pagePermitted('/toko/pos/bill/b1/split', role('WAITER'))).toBe(true)
    expect(pagePermitted('/toko/pos/tables', role('WAREHOUSE'))).toBe(false)
    expect(pagePermitted('/toko/pos/bill/b1', staffOf(['bill.accept']))).toBe(true)
    expect(pagePermitted('/toko/pos/bill/b1/merge', staffOf(['bill.accept']))).toBe(false)
    expect(pagePermitted('/toko/pos/more', staffOf([]))).toBe(true)
  })

  it('sends denied staff to a page they can use', async () => {
    expect(await deniedRedirect('/toko/pos/sell', role('CASHIER'), cashierRegister)).toBeNull()
    expect(await deniedRedirect('/toko/pos/shift/open', role('WAITER'), cashierRegister)).toBe('tables')
    expect(await deniedRedirect('/toko/pos/sell', role('WAREHOUSE'), cashierRegister)).toBe('more')
    expect(
      await deniedRedirect('/toko/pos/sell', role('WAITER'), { isWaiter: false, fnbEnabled: async () => false }),
    ).toBe('more')
    expect(await deniedRedirect('/toko/pos/shift', staffOf(['sale.create']), cashierRegister)).toBe('sell')
  })

  it('never sends anyone to Sell on a waiter register, which would loop', async () => {
    const waiterRegister = { isWaiter: true, fnbEnabled: async () => false }
    expect(await deniedRedirect('/toko/pos/tables', staffOf(['sale.create']), waiterRegister)).toBe('more')
  })

  it("keeps everyone but the owner off the screens that write to someone else's shift (BR-SHF-011)", () => {
    const shift = { opened_by: 'owner' }
    for (const path of ['/toko/pos/sell', '/toko/pos/pay', '/toko/pos/cash', '/toko/pos/return/s1']) {
      expect(ownerRedirect(path, role('CASHIER'), shift)).toBe('shift')
      expect(ownerRedirect(path, role('SUPERVISOR'), shift)).toBe('shift')
      expect(ownerRedirect(path, staffOf(['sale.create']), shift)).toBe('more')
      expect(ownerRedirect(path, { ...role('CASHIER'), staffId: 'owner' }, shift)).toBeNull()
      expect(ownerRedirect(path, role('CASHIER'), null)).toBeNull()
    }
    // Closing is the one exception: a supervisor may do it for the owner.
    expect(ownerRedirect('/toko/pos/shift/close', role('SUPERVISOR'), shift)).toBeNull()
    expect(ownerRedirect('/toko/pos/shift/close', role('CASHIER'), shift)).toBe('shift')
    for (const path of ['/toko/pos/shift', '/toko/pos/tables', '/toko/pos/history']) {
      expect(ownerRedirect(path, role('CASHIER'), shift)).toBeNull()
    }
  })
})
