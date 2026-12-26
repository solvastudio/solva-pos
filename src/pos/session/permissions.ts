import type { PermissionCode } from '~/modules/identity/shared'
import { getSessionState, hasPermission, type StaffSessionContext } from './session'

export const POS_ACTION_PERMISSIONS = {
  createSale: 'sale.create',
  voidSale: 'sale.void',
  approveReturn: 'return.approve',
  applyManualDiscount: 'discount.manual',
  approveDiscount: 'discount.approve',
  openDrawer: 'drawer.open',
  editBill: 'bill.edit',
  voidBillItem: 'bill.void_item',
  handoverBill: 'bill.handover',
  acceptBill: 'bill.accept',
  openCloseShift: 'shift.open_close',
  cashMovement: 'cash.in_out',
  viewShiftVariance: 'shift.view_variance',
  forceCloseShift: 'shift.force_close',
  unlockOverride: 'screen.unlock_override',
  viewCustomerPhone: 'customer.view_phone',
} as const satisfies Record<string, PermissionCode>

export type PosAction = keyof typeof POS_ACTION_PERMISSIONS

/** Permission check for the signed-in staff (BR-AUT-009). Nobody signed in may do nothing. */
export function can(action: PosAction, staff: StaffSessionContext | null = getSessionState().staff): boolean {
  return hasPermission(POS_ACTION_PERMISSIONS[action], staff)
}

const BILL_ACTIONS = ['editBill', 'voidBillItem', 'handoverBill', 'acceptBill'] as const

/** Whether `staff` may open the POS page at `path`; pages not listed here are open to all staff. */
export function pagePermitted(path: string, staff: StaffSessionContext): boolean {
  const [screen, , sub] = (path.split('/pos/')[1] ?? '').split('/')
  const usesBills = () => BILL_ACTIONS.some((action) => can(action, staff))
  switch (screen) {
    case 'sell':
    case 'pay':
      return can('createSale', staff)
    case 'shift':
      return can('openCloseShift', staff)
    case 'tables':
    case 'bills':
      return usesBills()
    case 'bill':
      return sub === 'split' || sub === 'merge' ? can('editBill', staff) : usesBills()
    default:
      return true
  }
}

/** Where to send `staff` instead of `path`, or null when the page is allowed. */
export async function deniedRedirect(
  path: string,
  staff: StaffSessionContext,
  register: { isWaiter: boolean; fnbEnabled: () => Promise<boolean> },
): Promise<'sell' | 'tables' | 'more' | null> {
  if (pagePermitted(path, staff)) return null
  // A waiter register has no Sell page: sending anyone there would bounce back forever.
  if (!register.isWaiter && can('createSale', staff)) return 'sell'
  if (pagePermitted('/pos/tables', staff) && (register.isWaiter || (await register.fnbEnabled()))) return 'tables'
  return 'more'
}
