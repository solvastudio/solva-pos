import { afterEach, describe, expect, it } from 'vitest'
import {
  __clearOperationActivityPortForTests,
  assertOutletNotInOperation,
  assertTenantNotInOperation,
  OUTLET_IN_OPERATION_KEY,
  registerOperationActivityPort,
  TENANT_IN_OPERATION_KEY,
} from './operation-activity.port'

describe('identity/server/operation-activity.port', () => {
  afterEach(() => {
    __clearOperationActivityPortForTests()
  })

  it('allows changes when both shifts and bills are zero', async () => {
    registerOperationActivityPort({
      countOpenShiftsInOutlet: async () => 0,
      countOpenBillsInOutlet: async () => 0,
      countOpenShiftsInTenant: async () => 0,
      countOpenBillsInTenant: async () => 0,
    })
    await expect(assertOutletNotInOperation(null as never, 't', 'o')).resolves.toBeUndefined()
    await expect(assertTenantNotInOperation(null as never, 't')).resolves.toBeUndefined()
  })

  it('rejects outlet change with OUTLET_IN_OPERATION when shifts or bills are open', async () => {
    registerOperationActivityPort({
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

    registerOperationActivityPort({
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
    registerOperationActivityPort({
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

    registerOperationActivityPort({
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
