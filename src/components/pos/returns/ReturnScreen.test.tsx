// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui/Toast'
import { changeLocale } from '~/i18n'
import { toMoney } from '~/lib/kernel'
import type { BootResult } from '~/pos/boot/boot'
import { setMeta } from '~/pos/data/meta.repo'
import { deleteTenantDbForTests, openTenantDb } from '~/pos/db/solva-db'
import type { CreditNoteLineRecord } from '~/pos/db/types'
import { addItem, createEmptyCart, setLineDiscount } from '~/pos/domain/cart'
import { clearSession, startSession } from '~/pos/session/session'
import { finalizeSale } from '~/pos/usecases/sales/finalize-sale'
import { openShift } from '~/pos/usecases/shift/open-shift'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { ReturnScreen } from './ReturnScreen'

const T1 = '0192a000-0000-7000-8000-00000000f101'
const OUT = '0192a000-0000-7000-8000-00000000f102'
const REG = '0192a000-0000-7000-8000-00000000f103'
const DEV = '0192a000-0000-7000-8000-00000000f104'
const STAFF = '0192a000-0000-7000-8000-00000000f105'
const ROLE = '0192a000-0000-7000-8000-00000000f106'
const LE = '0192a000-0000-7000-8000-00000000f107'
const TR = '0192a000-0000-7000-8000-00000000f108'
const PM_CASH = '0192a000-0000-7000-8000-00000000f109'
const SUPERVISOR = '0192a000-0000-7000-8000-00000000f110'

// The PIN check has its own tests: approve with one click here.
vi.mock('~/components/pos/SupervisorPinDialog', () => ({
  SupervisorPinDialog: ({
    onApproved,
  }: {
    onApproved: (res: { approverId: string; reason: string }) => void
  }) => (
    <button type="button" onClick={() => onApproved({ approverId: SUPERVISOR, reason: '' })}>
      approve-stub
    </button>
  ),
}))

async function seedReturnDb() {
  const db = await openTenantDb(T1)
  const device = {
    device_id: DEV,
    credential: 'c',
    credential_expires_at: '2027-01-01T00:00:00.000Z',
    tenant_id: T1,
    slug: 'demo',
    register_id: REG,
    outlet_id: OUT,
    register_type: 'CASHIER' as const,
  }
  await setMeta(db, 'device', device)
  await db.outlet.put({
    id: OUT,
    legal_entity_id: LE,
    code: 'OUT01',
    name: 'Outlet 1',
    timezone: 'Asia/Jakarta',
    day_cutoff_time: '04:00',
    price_tax_mode: 'EXCLUSIVE',
    tax_profile: 'PPN',
    cash_rounding_unit: 100,
    deleted_at: null,
  })
  await db.legal_entity.put({ id: LE, name: 'PT Demo', npwp: null, is_pkp: false, deleted_at: null })
  await db.tax_rate_history.put({
    id: TR,
    tax_code: 'PPN',
    outlet_id: null,
    outlet_key: 'TENANT',
    effective_from: '2025-01-01',
    rate: '11',
  })
  await db.cash_master.put({
    id: REG,
    outlet_id: OUT,
    code: 'POS01',
    name: 'Kasir 1',
    register_type: 'CASHIER',
    invoice_prefix: 'OUT01-POS01',
    deleted_at: null,
  })
  await db.register_invoice_prefix.put({
    id: 'p1',
    register_id: REG,
    effective_month: '2026-11-01',
    invoice_prefix: 'OUT01-POS01',
    deleted_at: null,
  })
  await db.app_user.put({ id: STAFF, display_name: 'Sari', is_active: true, deleted_at: null })
  await db.staff_pin.put({
    id: 'sp1',
    user_id: STAFF,
    device_salt: 's',
    pin_hash: 'h',
    kdf_algo: 'PBKDF2_SHA256',
    kdf_params: { memorySize: 0, iterations: 1, parallelism: 1, hashLength: 32 },
    kdf_salt: 'ks',
    pin_epoch: 1,
    deleted_at: null,
  })
  await db.role.put({ id: ROLE, code: 'CASHIER', name: 'Cashier', deleted_at: null })
  await db.user_outlet.put({ id: 'uo1', user_id: STAFF, outlet_id: OUT, role_id: ROLE, deleted_at: null })
  await db.role_permission.bulkPut([
    { id: 'rp1', role_id: ROLE, permission_code: 'sale.create' },
  ])
  await db.payment_method.put({
    id: PM_CASH,
    code: 'CASH',
    name: 'Tunai',
    kind: 'CASH',
    requires_reference: false,
    sort_order: 1,
    is_active: true,
    deleted_at: null,
  })

  await startSession(db, STAFF, OUT)
  const now = () => Date.parse('2026-11-20T09:00:00.000Z')
  await openShift(db, { openingCash: 100_000, staffId: STAFF }, { nowMs: now })

  let cart = createEmptyCart({
    finalizeId: '0192a000-0000-7000-8000-00000000f201',
    config: {
      priceTaxMode: 'EXCLUSIVE',
      taxProfile: 'PPN',
      taxRate: '11',
      serviceChargeEnabled: false,
      serviceChargeRate: '0',
      serviceChargeTaxable: true,
    },
    cashRoundingUnit: 100,
    taxRateId: TR,
    createdAt: '2026-11-20T09:05:00.000Z',
    shiftId: null,
  })
  const added = addItem(
    cart,
    {
      skuId: '0192a000-0000-7000-8000-00000000f301',
      productId: '0192a000-0000-7000-8000-00000000f302',
      uomId: '0192a000-0000-7000-8000-00000000f303',
      skuCode: 'SUS',
      itemName: 'Susu UHT 1L',
      uomCode: 'pcs',
      conversionFactor: '1',
      taxable: true,
      productType: 'RETAIL',
      trackStock: true,
      allowFraction: false,
      price: { kind: 'PRICE', price: toMoney(17_900), source: 'OUTLET' },
    },
    { newId: '0192a000-0000-7000-8000-00000000f304', qtyInput: '3' },
  )
  if (!added.ok) throw new Error('expected ok')
  const disc = setLineDiscount(added.cart, added.touchedLineId, { type: 'PERCENT', pct: '10' })
  if (!disc.ok) throw new Error('expected ok')
  cart = disc.cart

  const sale = await finalizeSale(
    db,
    {
      cart,
      payments: [{ methodId: PM_CASH, methodCode: 'CASH', methodName: 'Tunai', kind: 'CASH', amount: toMoney(100_000) }],
      staffId: STAFF,
    },
    { nowMs: now },
  )

  const bootResult: BootResult = {
    kind: 'READY',
    db,
    tenantId: T1,
    slug: 'demo',
    device,
    state: { kind: 'OK' },
    locale: 'en-US',
    tenant: { id: T1, name: 'Demo Toko', default_locale: 'en-US' },
    releaseLock: () => {},
  }
  return { db, bootResult, saleId: sale.saleId }
}

beforeEach(async () => {
  // Same business date as the seeded shift; a later date blocks returns (BR-SHF-014).
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.parse('2026-11-20T09:10:00.000Z'))
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
  await changeLocale('en-US')
})

afterEach(async () => {
  vi.unstubAllGlobals()
  cleanup()
  clearSession()
  vi.restoreAllMocks()
  vi.useRealTimers()
  await deleteTenantDbForTests(T1)
})

describe('ReturnScreen (SCR-P11)', () => {
  it('computes live V-18 preview (Rp17,900) and shows offline EmptyState when remote lookup fails offline', async () => {
    const user = userEvent.setup()
    const { bootResult, saleId } = await seedReturnDb()

    const { container } = await renderWithRouter(
      <ToastProvider>
        <ReturnScreen tenant="demo" saleId={saleId} bootResult={bootResult} />
      </ToastProvider>,
      { url: `/demo/pos/return/${saleId}`, tenant: { id: T1, slug: 'demo', name: 'Demo' } },
    )

    await waitFor(() => {
      expect(screen.getByText('Susu UHT 1L')).toBeTruthy()
    })

    const plusBtn = screen.getByRole('button', { name: 'Return qty +' })
    await user.click(plusBtn)

    await waitFor(() => {
      expect(screen.getByText('Rp17,900')).toBeTruthy()
    })

    const axeRes = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false }, 'landmark-unique': { enabled: false } },
    })
    expect(axeRes.violations).toEqual([])

    cleanup()

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    await renderWithRouter(
      <ToastProvider>
        <ReturnScreen tenant="demo" saleId="lookup" initialInvoiceNo="OUT01-REMOTE-1" bootResult={bootResult} />
      </ToastProvider>,
      { url: '/demo/pos/return/lookup', tenant: { id: T1, slug: 'demo', name: 'Demo' } },
    )

    await waitFor(() => {
      expect(screen.getByText('Needs online connection')).toBeTruthy()
    })
  })

  it('uses the server quantities for a local invoice (BR-RTR-011)', async () => {
    const { db, bootResult, saleId } = await seedReturnDb()
    const sale = (await db.sale.get(saleId))!
    const line = (await db.sale_line.where('sale_id').equals(saleId).toArray())[0]!
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          Response.json({
            sale: {
              id: saleId,
              outlet_id: OUT,
              register_id: REG,
              invoice_no: sale.invoice_no,
              business_date: sale.business_date,
              status: 'PAID',
              price_tax_mode: 'EXCLUSIVE',
              cash_rounding_unit: 100,
              receipt_locale: 'en-US',
              grand_total: sale.grand_total,
              payments: [],
              credit_note_ids: ['0192a000-0000-7000-8000-00000000f401'],
            },
            lines: [
              {
                id: line.id,
                line_no: 1,
                line_kind: 'ITEM',
                sku_id: line.sku_id,
                uom_id: line.uom_id,
                item_name: line.item_name,
                uom_code: line.uom_code,
                qty: '3',
                conversion_factor: '1',
                unit_price: line.unit_price,
                line_net: line.line_net,
                bill_discount_alloc: 0,
                service_alloc: 0,
                tax_alloc: line.tax_alloc,
                disposition_default: 'KEMBALI_STOK',
                returned_so_far: { qty: '2', net: 32_220, sc: 0, tax: 3_544 },
              },
            ],
          }),
        ),
      ),
    )

    await renderWithRouter(
      <ToastProvider>
        <ReturnScreen tenant="demo" saleId={saleId} bootResult={bootResult} />
      </ToastProvider>,
      { url: `/demo/pos/return/${saleId}`, tenant: { id: T1, slug: 'demo', name: 'Demo' } },
    )

    const qtyInput = await screen.findByRole('textbox', { name: /Return qty Susu/i })
    fireEvent.change(qtyInput, { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Process Return' }))

    expect(await screen.findByText('Exceeds the remaining 1.')).toBeTruthy()
    expect(screen.queryByText('Remaining quantity was not checked with the server.')).toBeNull()
  })

  it('asks to close a shift left over from an earlier business date (BR-SHF-014)', async () => {
    const user = userEvent.setup()
    const { bootResult, saleId } = await seedReturnDb()
    vi.setSystemTime(Date.parse('2026-11-22T09:00:00.000Z'))

    await renderWithRouter(
      <ToastProvider>
        <ReturnScreen tenant="demo" saleId={saleId} bootResult={bootResult} />
      </ToastProvider>,
      { url: `/demo/pos/return/${saleId}`, tenant: { id: T1, slug: 'demo', name: 'Demo' } },
    )

    await user.click(await screen.findByRole('button', { name: 'Return qty +' }))
    await user.click(screen.getByRole('button', { name: 'Process Return' }))

    expect(await screen.findByText(/business day has changed/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'approve-stub' })).toBeNull()
  })

  it('reloads the invoice when another tab returned it first (BR-RTR-009)', async () => {
    const user = userEvent.setup()
    const { db, bootResult, saleId } = await seedReturnDb()
    const line = (await db.sale_line.where('sale_id').equals(saleId).toArray())[0]!

    await renderWithRouter(
      <ToastProvider>
        <ReturnScreen tenant="demo" saleId={saleId} bootResult={bootResult} />
      </ToastProvider>,
      { url: `/demo/pos/return/${saleId}`, tenant: { id: T1, slug: 'demo', name: 'Demo' } },
    )

    await user.click(await screen.findByRole('button', { name: 'Return qty +' }))
    expect(screen.getByText('Remaining quantity was not checked with the server.')).toBeTruthy()

    // The other tab returns everything while this screen is still open.
    await db.credit_note_line.put({
      id: '0192a000-0000-7000-8000-00000000f402',
      credit_note_id: '0192a000-0000-7000-8000-00000000f403',
      sale_line_id: line.id,
      qty_returned: '3',
      refund_net: line.line_net,
      refund_service: 0,
      refund_tax: line.tax_alloc,
    } as CreditNoteLineRecord)

    await user.click(screen.getByRole('button', { name: 'Process Return' }))
    await user.click(await screen.findByRole('button', { name: 'approve-stub' }))

    expect(
      await screen.findByText('Unable to complete return. Check quantities and try again.'),
    ).toBeTruthy()
    await waitFor(() => {
      expect(
        (screen.getByRole('button', { name: 'Return qty +' }) as HTMLButtonElement).disabled,
      ).toBe(true)
    })
  })

  it('parses comma-decimal qty in id-ID and keeps Proses Retur enabled with an error message', async () => {
    await changeLocale('id-ID')
    const { bootResult, saleId } = await seedReturnDb()

    await renderWithRouter(
      <ToastProvider>
        <ReturnScreen tenant="demo" saleId={saleId} bootResult={bootResult} />
      </ToastProvider>,
      { url: `/demo/pos/return/${saleId}`, tenant: { id: T1, slug: 'demo', name: 'Demo' } },
    )

    await waitFor(() => {
      expect(screen.getByText('Susu UHT 1L')).toBeTruthy()
    })

    const qtyInput = screen.getByLabelText('Jumlah retur Susu UHT 1L') as HTMLInputElement
    fireEvent.change(qtyInput, { target: { value: '0,5' } })

    const submitBtn = screen.getByRole('button', { name: 'Proses Retur' }) as HTMLButtonElement
    expect(submitBtn.disabled).toBe(false)

    fireEvent.change(qtyInput, { target: { value: '0.5' } })
    expect(await screen.findByText('Gunakan koma untuk desimal (mis. 1,5).')).toBeTruthy()
    expect(submitBtn.disabled).toBe(false)

    // Submitting with an invalid quantity must not open the supervisor dialog.
    fireEvent.click(submitBtn)
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.change(qtyInput, { target: { value: '99' } })
    expect(await screen.findByText('Melebihi sisa 3.')).toBeTruthy()
  })
})
