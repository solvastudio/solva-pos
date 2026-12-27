// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import type { BootResult } from '~/pos/boot/boot'
import { deleteTenantDbForTests, openTenantDb } from '~/pos/db/solva-db'
import type { BillRecord } from '~/pos/db/types'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { PayRouteScreen } from './PayRouteScreen'

// Only the day-change gate is under test; pricing and the payment form have their own tests.
vi.mock('~/components/pos/shell/PosWorkspaceShell', () => ({
  PosWorkspaceShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock('./PaymentScreen', () => ({ PaymentScreen: () => <p>payment-form</p> }))
vi.mock('~/pos/domain/config-snapshot', () => ({
  buildConfigSnapshot: async () => ({ ok: true, config: { taxProfile: 'NONE' }, cashRoundingUnit: 0, taxRateId: null }),
}))
vi.mock('~/pos/domain/bill-payment', () => ({ buildCartFromBill: () => ({ lines: [] }) }))
vi.mock('~/pos/hooks/use-bill-tax-lookup', () => ({ useBillTaxLookup: () => null }))

const T1 = '0192a000-0000-7000-8000-000000002201'
const OUT = '0192a000-0000-7000-8000-000000002202'
const REG = '0192a000-0000-7000-8000-000000002203'
const SHIFT_DATE = '2020-01-01'
const LATER_DATE = '2020-01-02'

beforeEach(async () => {
  await changeLocale('en-US')
})

afterEach(async () => {
  cleanup()
  await deleteTenantDbForTests(T1)
})

function bill(id: string, businessDate: string, parentId: string | null = null): BillRecord {
  return { id, status: 'OPEN', parent_bill_id: parentId, split_mode: null, business_date: businessDate } as BillRecord
}

async function renderPay(billId: string, bills: BillRecord[]) {
  const db = await openTenantDb(T1)
  await db.outlet.put({
    id: OUT,
    legal_entity_id: 'le',
    code: 'OUT01',
    name: 'Outlet 1',
    timezone: 'Asia/Jakarta',
    day_cutoff_time: '04:00',
    price_tax_mode: 'EXCLUSIVE',
    deleted_at: null,
  })
  await db.shift.put({
    id: 'shift-1',
    tenant_id: T1,
    outlet_id: OUT,
    register_id: REG,
    device_id: 'dev-1',
    status: 'OPEN',
    opening_cash: 0,
    opened_by: 'cashier-1',
    created_at_device: '2020-01-01T01:00:00.000Z',
    occurred_at: '2020-01-01T01:00:00.000Z',
    business_date: SHIFT_DATE,
    closed_at: null,
    counted_cash: null,
    sync_status: 'SYNCED',
  })
  await db.bill.bulkPut(bills)
  const bootResult = {
    kind: 'READY',
    db,
    tenantId: T1,
    slug: 'demo',
    device: { register_id: REG, outlet_id: OUT, register_type: 'CASHIER' },
  } as unknown as BootResult
  await renderWithRouter(<PayRouteScreen tenant="demo" billId={billId} bootResult={bootResult} />, {
    url: '/demo/pos/pay',
    tenant: { id: T1, slug: 'demo', name: 'Demo' },
  })
}

describe('PayRouteScreen on a shift from an earlier business day (BR-SHF-014)', () => {
  it('still takes payment for a split of a bill opened before the day changed', async () => {
    await renderPay('child', [bill('parent', SHIFT_DATE), bill('child', LATER_DATE, 'parent')])
    expect(await screen.findByText('payment-form')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('blocks a bill opened after the day changed', async () => {
    await renderPay('late', [bill('late', LATER_DATE)])
    expect((await screen.findByRole('alert')).textContent).toContain('business day has changed')
    expect(screen.queryByText('payment-form')).toBeNull()
  })
})
