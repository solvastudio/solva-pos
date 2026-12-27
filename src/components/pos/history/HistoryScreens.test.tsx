// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetViews } from '~/components/pos/view-memory'
import { ToastProvider } from '~/components/ui/Toast'
import { changeLocale } from '~/i18n'
import { toMoney } from '~/lib/kernel'
import type { BootResult } from '~/pos/boot/boot'
import { setMeta } from '~/pos/data/meta.repo'
import { deleteTenantDbForTests, openTenantDb, type SolvaDb } from '~/pos/db/solva-db'
import type { CreditNoteLineRecord, CreditNoteRecord } from '~/pos/db/types'
import { addItem, createEmptyCart } from '~/pos/domain/cart'
import { clearSession, startSession } from '~/pos/session/session'
import { finalizeSale } from '~/pos/usecases/sales/finalize-sale'
import { closeShift } from '~/pos/usecases/shift/close-shift'
import { openShift } from '~/pos/usecases/shift/open-shift'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { HistoryListScreen } from './HistoryListScreen'
import { SaleDetailScreen } from './SaleDetailScreen'

const T1 = '0192a000-0000-7000-8000-00000000e101'
const OUT = '0192a000-0000-7000-8000-00000000e102'
const REG = '0192a000-0000-7000-8000-00000000e103'
const DEV = '0192a000-0000-7000-8000-00000000e104'
const STAFF = '0192a000-0000-7000-8000-00000000e105'
const ROLE = '0192a000-0000-7000-8000-00000000e106'
const LE = '0192a000-0000-7000-8000-00000000e107'
const PM_CASH = '0192a000-0000-7000-8000-00000000e108'

async function seedHistoryDb(): Promise<{ db: SolvaDb; bootResult: BootResult; saleId: string }> {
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
    cash_rounding_unit: 100,
    deleted_at: null,
  })
  await db.legal_entity.put({ id: LE, name: 'PT Demo', npwp: null, is_pkp: false, deleted_at: null })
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
    { id: 'rp2', role_id: ROLE, permission_code: 'shift.open_close' },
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
    finalizeId: '0192a000-0000-7000-8000-00000000e201',
    config: {
      priceTaxMode: 'EXCLUSIVE',
      taxProfile: 'NONE',
      taxRate: '0',
      serviceChargeEnabled: false,
      serviceChargeRate: '0',
      serviceChargeTaxable: true,
    },
    cashRoundingUnit: 100,
    taxRateId: null,
    createdAt: '2026-11-20T09:05:00.000Z',
    shiftId: null,
  })
  const added = addItem(
    cart,
    {
      skuId: '0192a000-0000-7000-8000-00000000e301',
      productId: '0192a000-0000-7000-8000-00000000e302',
      uomId: '0192a000-0000-7000-8000-00000000e303',
      skuCode: 'KOP',
      itemName: 'Kopi Tubruk',
      uomCode: 'pcs',
      conversionFactor: '1',
      taxable: false,
      productType: 'RETAIL',
      trackStock: true,
      allowFraction: false,
      price: { kind: 'PRICE', price: toMoney(15_000), source: 'DEFAULT' },
    },
    { newId: '0192a000-0000-7000-8000-00000000e304' },
  )
  if (!added.ok) throw new Error('expected ok')
  cart = added.cart

  const sale = await finalizeSale(
    db,
    {
      cart,
      payments: [{ methodId: PM_CASH, methodCode: 'CASH', methodName: 'Tunai', kind: 'CASH', amount: toMoney(15_000) }],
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
  forgetViews()
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.parse('2026-11-20T09:00:00.000Z'))
  await changeLocale('en-US')
})

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  cleanup()
  clearSession()
  await deleteTenantDbForTests(T1)
})

describe('HistoryListScreen & SaleDetailScreen (SCR-P10)', () => {
  it('renders sales list, prompts server search for missing invoice, and enforces void disable after close shift', async () => {
    const user = userEvent.setup()
    const { db, bootResult, saleId } = await seedHistoryDb()

    const { container } = await renderWithRouter(
      <ToastProvider>
        <HistoryListScreen tenant="demo" bootResult={bootResult} />
      </ToastProvider>,
      { url: '/demo/pos/history', tenant: { id: T1, slug: 'demo', name: 'Demo' } },
    )

    await waitFor(() => {
      expect(screen.getByText('OUT01-POS01-1126-000001')).toBeTruthy()
    })

    const searchInput = screen.getByLabelText('Search invoice or staff')
    await user.type(searchInput, 'OUT01-999999')
    expect(screen.getByText('Search on Server')).toBeTruthy()

    const axeRes = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false }, 'landmark-unique': { enabled: false } },
    })
    expect(axeRes.violations).toEqual([])

    cleanup()

    // Close shift so sale is from closed shift -> void button must be disabled
    await closeShift(db, { countedCash: 115_000, staffId: STAFF }, { nowMs: () => Date.parse('2026-11-20T10:00:00.000Z') })

    await renderWithRouter(
      <ToastProvider>
        <SaleDetailScreen tenant="demo" saleId={saleId} bootResult={bootResult} />
      </ToastProvider>,
      { url: `/demo/pos/history/${saleId}`, tenant: { id: T1, slug: 'demo', name: 'Demo' } },
    )

    await waitFor(() => {
      expect(screen.getByText('Kopi Tubruk')).toBeTruthy()
      const voidBtn = screen.getByRole('button', { name: 'Void Invoice' }) as HTMLButtonElement
      expect(voidBtn.disabled).toBe(true)
    })
    expect(screen.getByText('Shift is already closed — issue a return instead.')).toBeTruthy()
  })

  it('places void reason category inside the Void Invoice approval dialog rather than the page body', async () => {
    const user = userEvent.setup()
    const { db, bootResult, saleId } = await seedHistoryDb()

    const supId = '0192a000-0000-7000-8000-00000000e199'
    const supRoleId = '0192a000-0000-7000-8000-00000000e198'
    await db.app_user.put({ id: supId, display_name: 'Budi', is_active: true, deleted_at: null })
    await db.staff_pin.put({
      id: 'sp2',
      user_id: supId,
      device_salt: 's2',
      pin_hash: 'h2',
      kdf_algo: 'PBKDF2_SHA256',
      kdf_params: { memorySize: 0, iterations: 1, parallelism: 1, hashLength: 32 },
      kdf_salt: 'ks2',
      pin_epoch: 1,
      deleted_at: null,
    })
    await db.role.put({ id: supRoleId, code: 'SUPERVISOR', name: 'Supervisor', deleted_at: null })
    await db.user_outlet.put({ id: 'uo2', user_id: supId, outlet_id: OUT, role_id: supRoleId, deleted_at: null })
    await db.role_permission.put({ id: 'rp-void', role_id: supRoleId, permission_code: 'sale.void' })

    await renderWithRouter(
      <ToastProvider>
        <SaleDetailScreen tenant="demo" saleId={saleId} bootResult={bootResult} />
      </ToastProvider>,
      { url: `/demo/pos/history/${saleId}`, tenant: { id: T1, slug: 'demo', name: 'Demo' } },
    )

    await waitFor(() => {
      expect(screen.getByText('Kopi Tubruk')).toBeTruthy()
    })

    // Standalone Void reason card should not appear on the detail page itself
    expect(screen.queryByLabelText('Void reason')).toBeNull()

    const voidBtn = screen.getByRole('button', { name: 'Void Invoice' }) as HTMLButtonElement
    expect(voidBtn.disabled).toBe(false)
    await user.click(voidBtn)

    const dialog = await screen.findByRole('dialog', { name: 'Supervisor Approval — Void Invoice' })
    const inDialog = within(dialog)
    expect(await inDialog.findByLabelText('Void reason')).toBeTruthy()
    expect(inDialog.getByLabelText('Reason')).toBeTruthy()
    expect(inDialog.getByLabelText('Approver username')).toBeTruthy()
  })

  it('filters Today by actual outlet business date even when an older shift is still open', async () => {
    const user = userEvent.setup()
    const { db, bootResult } = await seedHistoryDb()

    // Simulate next business day (2026-11-21 14:34 Asia/Jakarta = 07:34Z) without closing the 2026-11-20 shift.
    const nextDayIso = '2026-11-21T07:34:00.000Z'
    const nextDayMs = Date.parse(nextDayIso)
    vi.setSystemTime(nextDayMs)

    let cart = createEmptyCart({
      finalizeId: '0192a000-0000-7000-8000-00000000e202',
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'NONE',
        taxRate: '0',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: true,
      },
      cashRoundingUnit: 100,
      taxRateId: null,
      createdAt: nextDayIso,
      shiftId: null,
    })
    const added = addItem(
      cart,
      {
        skuId: '0192a000-0000-7000-8000-00000000e301',
        productId: '0192a000-0000-7000-8000-00000000e302',
        uomId: '0192a000-0000-7000-8000-00000000e303',
        skuCode: 'KOP',
        itemName: 'Kopi Tubruk',
        uomCode: 'pcs',
        conversionFactor: '1',
        taxable: false,
        productType: 'RETAIL',
        trackStock: true,
        allowFraction: false,
        price: { kind: 'PRICE', price: toMoney(20_000), source: 'DEFAULT' },
      },
      { newId: '0192a000-0000-7000-8000-00000000e305' },
    )
    if (!added.ok) throw new Error('expected ok')
    cart = added.cart

    await finalizeSale(
      db,
      {
        cart,
        payments: [{ methodId: PM_CASH, methodCode: 'CASH', methodName: 'Tunai', kind: 'CASH', amount: toMoney(20_000) }],
        staffId: STAFF,
      },
      { nowMs: () => nextDayMs },
    )

    await renderWithRouter(
      <ToastProvider>
        <HistoryListScreen tenant="demo" bootResult={bootResult} />
      </ToastProvider>,
      { url: '/demo/pos/history', tenant: { id: T1, slug: 'demo', name: 'Demo' } },
    )

    await waitFor(() => {
      expect(screen.getByText('OUT01-POS01-1126-000002')).toBeTruthy()
    })
    expect(screen.queryByText('OUT01-POS01-1126-000001')).toBeNull()

    await user.click(screen.getByRole('radio', { name: 'All' }))
    expect(screen.getByText('OUT01-POS01-1126-000002')).toBeTruthy()
    expect(screen.getByText('OUT01-POS01-1126-000001')).toBeTruthy()
  })

  it('lists the credit notes of an invoice, blocks void, and queues a reprint (BR-RTR-010)', async () => {
    const user = userEvent.setup()
    const { db, bootResult, saleId } = await seedHistoryDb()
    const cnId = '0192a000-0000-7000-8000-00000000e401'
    await db.credit_note.put({
      id: cnId,
      cn_no: 'OUT01-POS01-NK-1126-000001',
      original_sale_id: saleId,
      original_invoice_no: 'OUT01-POS01-1126-000001',
      occurred_at: '2026-11-20T09:30:00.000Z',
      outlet_timezone: 'Asia/Jakarta',
      refund_gross: 15_000,
      rounding: 0,
      receipt_locale: 'en-US',
      sync_status: 'PENDING',
    } as CreditNoteRecord)

    await renderWithRouter(
      <ToastProvider>
        <SaleDetailScreen tenant="demo" saleId={saleId} bootResult={bootResult} />
      </ToastProvider>,
      { url: `/demo/pos/history/${saleId}`, tenant: { id: T1, slug: 'demo', name: 'Demo' } },
    )

    expect(await screen.findByText('OUT01-POS01-NK-1126-000001')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Void Invoice' }) as HTMLButtonElement).disabled).toBe(true)

    await user.click(
      screen.getByRole('button', { name: 'Reprint Note OUT01-POS01-NK-1126-000001' }),
    )
    await waitFor(async () => {
      const jobs = await db.print_job.where('entity_id').equals(cnId).toArray()
      expect(jobs.map((j) => j.kind)).toContain('REPRINT')
    })
  })

  it('blocks void when the server already has a return from another register (BR-RTR-011)', async () => {
    const user = userEvent.setup()
    const { db, bootResult, saleId } = await seedHistoryDb()
    const sale = (await db.sale.get(saleId))!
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
              grand_total: 15_000,
              payments: [],
              credit_note_ids: ['0192a000-0000-7000-8000-00000000e404'],
            },
            lines: [],
          }),
        ),
      ),
    )

    await renderWithRouter(
      <ToastProvider>
        <SaleDetailScreen tenant="demo" saleId={saleId} bootResult={bootResult} />
      </ToastProvider>,
      { url: `/demo/pos/history/${saleId}`, tenant: { id: T1, slug: 'demo', name: 'Demo' } },
    )

    await user.click(await screen.findByRole('button', { name: 'Void Invoice' }))

    expect(await screen.findByText('This invoice has a return — it cannot be voided.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Void Invoice' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows a returned chip and a credit note tab (BR-RTR-010)', async () => {
    const user = userEvent.setup()
    const { db, bootResult, saleId } = await seedHistoryDb()
    const saleLine = (await db.sale_line.where('sale_id').equals(saleId).toArray())[0]!
    const cnId = '0192a000-0000-7000-8000-00000000e402'
    await db.credit_note.put({
      id: cnId,
      cn_no: 'OUT01-POS01-NK-1126-000002',
      original_sale_id: saleId,
      original_invoice_no: 'OUT01-POS01-1126-000001',
      business_date: '2026-11-20',
      occurred_at: '2026-11-20T09:30:00.000Z',
      refund_gross: 15_000,
      rounding: 0,
      sync_status: 'PENDING',
    } as CreditNoteRecord)
    await db.credit_note_line.put({
      id: '0192a000-0000-7000-8000-00000000e403',
      credit_note_id: cnId,
      sale_line_id: saleLine.id,
      qty_returned: saleLine.qty,
      refund_net: 15_000,
      refund_service: 0,
      refund_tax: 0,
    } as CreditNoteLineRecord)

    await renderWithRouter(
      <ToastProvider>
        <HistoryListScreen tenant="demo" bootResult={bootResult} />
      </ToastProvider>,
      { url: '/demo/pos/history', tenant: { id: T1, slug: 'demo', name: 'Demo' } },
    )

    expect(await screen.findByText('Fully returned')).toBeTruthy()
    await user.click(screen.getByText('Credit Notes'))
    expect(await screen.findByText('OUT01-POS01-NK-1126-000002')).toBeTruthy()
  })

  it('shows 100 sales at first, loads more, and remembers that after leaving', async () => {
    const user = userEvent.setup()
    const { db, bootResult, saleId } = await seedHistoryDb()
    const sale = (await db.sale.get(saleId))!
    await db.sale.bulkPut(
      Array.from({ length: 149 }, (_, i) => ({
        ...sale,
        id: `${saleId}-${i}`,
        invoice_no: `COPY-${i}`,
      })),
    )
    const view = () =>
      renderWithRouter(
        <ToastProvider>
          <HistoryListScreen tenant="demo" bootResult={bootResult} />
        </ToastProvider>,
        { url: '/demo/pos/history', tenant: { id: T1, slug: 'demo', name: 'Demo' } },
      )
    const rows = () => screen.getAllByText(/^(COPY-|OUT01-POS01-)/)

    const first = await view()
    await waitFor(() => expect(rows()).toHaveLength(100))
    await user.click(screen.getByRole('button', { name: 'Load more' }))
    expect(rows()).toHaveLength(150)
    first.unmount()

    await view()
    await waitFor(() => expect(rows()).toHaveLength(150))
  })
})
