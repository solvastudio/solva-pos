import { afterEach, describe, expect, it } from 'vitest'
import {
  __clearOperationActivityPortForTests,
  assertOutletNotInOperation,
  assertTenantNotInOperation,
  OUTLET_IN_OPERATION_KEY,
  registerOperationActivityPort,
  TENANT_IN_OPERATION_KEY,
  type OperationActivityPort,
} from './operation-activity.port'

const zero = async () => 0
/** Registers a port in which everything not given counts as zero. */
function register(counts: Partial<OperationActivityPort>) {
  registerOperationActivityPort({
    countOpenShiftsInOutlet: zero,
    countOpenBillsInOutlet: zero,
    countOpenShiftsInTenant: zero,
    countOpenBillsInTenant: zero,
    countOpenShiftsOnRegister: zero,
    countOpenBillsOnRegister: zero,
    countIncomingTransfers: zero,
    countStockedSkus: zero,
    ...counts,
  })
}

describe('identity/server/operation-activity.port', () => {
  afterEach(() => {
    __clearOperationActivityPortForTests()
  })

  it('allows changes when both shifts and bills are zero', async () => {
    register({
      countOpenShiftsInOutlet: async () => 0,
      countOpenBillsInOutlet: async () => 0,
      countOpenShiftsInTenant: async () => 0,
      countOpenBillsInTenant: async () => 0,
    })
    await expect(assertOutletNotInOperation(null as never, 't', 'o')).resolves.toBeUndefined()
    await expect(assertTenantNotInOperation(null as never, 't')).resolves.toBeUndefined()
  })

  it('rejects outlet change with OUTLET_IN_OPERATION when shifts or bills are open', async () => {
    register({
      countOpenShiftsInOutlet: async () => 1,
      countOpenBillsInOutlet: async () => 0,
      countOpenShiftsInTenant: async () => 1,
      countOpenBillsInTenant: async () => 0,
    })
    await expect(assertOutletNotInOperation(null as never, 't', 'o')).rejects.toMatchObject({
      code: 'OUTLET_IN_OPERATION',
      message: OUTLET_IN_OPERATION_KEY,
      meta: { params: { shifts: '1', bills: '0' } },
    })

    register({
      countOpenShiftsInOutlet: async () => 0,
      countOpenBillsInOutlet: async () => 2,
      countOpenShiftsInTenant: async () => 0,
      countOpenBillsInTenant: async () => 2,
    })
    await expect(assertOutletNotInOperation(null as never, 't', 'o')).rejects.toMatchObject({
      code: 'OUTLET_IN_OPERATION',
      message: OUTLET_IN_OPERATION_KEY,
      meta: { params: { shifts: '0', bills: '2' } },
    })
  })

  it('rejects tenant change with OUTLET_IN_OPERATION and tenant message key', async () => {
    register({
      countOpenShiftsInOutlet: async () => 0,
      countOpenBillsInOutlet: async () => 0,
      countOpenShiftsInTenant: async () => 1,
      countOpenBillsInTenant: async () => 0,
    })
    await expect(assertTenantNotInOperation(null as never, 't')).rejects.toMatchObject({
      code: 'OUTLET_IN_OPERATION',
      message: TENANT_IN_OPERATION_KEY,
      meta: { params: { shifts: '1', bills: '0' } },
    })

    register({
      countOpenShiftsInOutlet: async () => 0,
      countOpenBillsInOutlet: async () => 0,
      countOpenShiftsInTenant: async () => 0,
      countOpenBillsInTenant: async () => 2,
    })
    await expect(assertTenantNotInOperation(null as never, 't')).rejects.toMatchObject({
      code: 'OUTLET_IN_OPERATION',
      message: TENANT_IN_OPERATION_KEY,
      meta: { params: { shifts: '0', bills: '2' } },
    })
  })
})
