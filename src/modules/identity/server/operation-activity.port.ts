import '@tanstack/react-start/server-only'
import type { TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'

/**
 * Read-only view of live operations and leftovers (open shifts, open F&B bills, stock). Identity owns
 * the port because it is the lowest layer; shift, fnb and inventory register the real counters in
 * server/composition.ts.
 */
export interface OperationActivityPort {
  countOpenShiftsInOutlet(tx: TenantTx, tenantId: string, outletId: string): Promise<number>
  countOpenBillsInOutlet(tx: TenantTx, tenantId: string, outletId: string): Promise<number>
  countOpenShiftsInTenant(tx: TenantTx, tenantId: string): Promise<number>
  countOpenBillsInTenant(tx: TenantTx, tenantId: string): Promise<number>
  countOpenShiftsOnRegister(tx: TenantTx, tenantId: string, registerId: string): Promise<number>
  countOpenBillsOnRegister(tx: TenantTx, tenantId: string, registerId: string): Promise<number>
  countIncomingTransfers(tx: TenantTx, tenantId: string, outletId: string): Promise<number>
  countStockedSkus(tx: TenantTx, tenantId: string, outletId: string): Promise<number>
}

const defaultPort: OperationActivityPort = {
  async countOpenShiftsInOutlet() {
    return 0
  },
  async countOpenBillsInOutlet() {
    return 0
  },
  async countOpenShiftsInTenant() {
    return 0
  },
  async countOpenBillsInTenant() {
    return 0
  },
  async countOpenShiftsOnRegister() {
    return 0
  },
  async countOpenBillsOnRegister() {
    return 0
  },
  async countIncomingTransfers() {
    return 0
  },
  async countStockedSkus() {
    return 0
  },
}

let activePort: OperationActivityPort = defaultPort

export function registerOperationActivityPort(port: OperationActivityPort): void {
  activePort = port
}

export function __clearOperationActivityPortForTests(): void {
  activePort = defaultPort
}

/** Message key shown in the admin UI when a guarded change is rejected. */
export const OUTLET_IN_OPERATION_KEY = 'admin.settings.outletInOperation'
export const TENANT_IN_OPERATION_KEY = 'admin.settings.tenantInOperation'

async function countOutletOperations(
  tx: TenantTx,
  tenantId: string,
  outletId: string,
): Promise<{ openShifts: number; openBills: number }> {
  const [openShifts, openBills] = await Promise.all([
    activePort.countOpenShiftsInOutlet(tx, tenantId, outletId),
    activePort.countOpenBillsInOutlet(tx, tenantId, outletId),
  ])
  return { openShifts, openBills }
}

/** Leftover work at an outlet, shown before it is switched off (BR-TNT-006). */
export async function countOutletLeftovers(tx: TenantTx, tenantId: string, outletId: string) {
  return {
    ...(await countOutletOperations(tx, tenantId, outletId)),
    incomingTransfers: await activePort.countIncomingTransfers(tx, tenantId, outletId),
    stockedSkus: await activePort.countStockedSkus(tx, tenantId, outletId),
  }
}

/** The same warning for a single register. */
export async function countRegisterLeftovers(tx: TenantTx, tenantId: string, registerId: string) {
  return {
    openShifts: await activePort.countOpenShiftsOnRegister(tx, tenantId, registerId),
    openBills: await activePort.countOpenBillsOnRegister(tx, tenantId, registerId),
  }
}

/** Rejects (OUTLET_IN_OPERATION) when the outlet has an OPEN shift or an OPEN bill. */
export async function assertOutletNotInOperation(
  tx: TenantTx,
  tenantId: string,
  outletId: string,
): Promise<void> {
  const { openShifts: shifts, openBills: bills } = await countOutletOperations(tx, tenantId, outletId)
  if (shifts > 0 || bills > 0) {
    throw new AppError('OUTLET_IN_OPERATION', OUTLET_IN_OPERATION_KEY, {
      params: { shifts: String(shifts), bills: String(bills) },
    })
  }
}

/** Same rule for changes that affect every outlet (category/product tax). */
export async function assertTenantNotInOperation(tx: TenantTx, tenantId: string): Promise<void> {
  const [shifts, bills] = await Promise.all([
    activePort.countOpenShiftsInTenant(tx, tenantId),
    activePort.countOpenBillsInTenant(tx, tenantId),
  ])
  if (shifts > 0 || bills > 0) {
    throw new AppError('OUTLET_IN_OPERATION', TENANT_IN_OPERATION_KEY, {
      params: { shifts: String(shifts), bills: String(bills) },
    })
  }
}
