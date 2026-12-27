import { expect, test } from '@playwright/test'
import { sql } from 'drizzle-orm'
import { withTenant } from '../../src/server/db'
import { pairDeviceViaUi } from './helpers/device'
import {
  loginStaffPin,
  openShiftUi,
  payAndFinish,
  readPrintJobs,
  scanBarcode,
  selectVirtualPrinter,
  waitOutboxAllAcked,
} from './helpers/pos'
import {
  createDualTaxTenant,
  DUAL_TAX_CASHIER_USERNAME,
  DUAL_TAX_CASHIER_PIN,
  DUAL_TAX_PRODUCTS,
  dualTaxPairingCode,
} from './helpers/seed-dual-tax'

test.use({ locale: 'id-ID' })

test.describe('F6 dual-tax PPN_PB1 cashier flow', () => {
  test('F6-01 scans PB1 + PPN items, shows split tax rows in cart, pays cash, prints, and syncs tax_code + dual rates', async ({
    browser,
  }) => {
    test.setTimeout(180_000)
    const t = await createDualTaxTenant('f6dual')
    const code = await dualTaxPairingCode(t, t.reg1Id)
    const ctx = await browser.newContext()
    const page = await ctx.newPage()

    await pairDeviceViaUi(page, t.slug, code, 'E2E Kasir Dual')
    await loginStaffPin(page, DUAL_TAX_CASHIER_USERNAME, DUAL_TAX_CASHIER_PIN)
    await page.waitForFunction(() => Boolean((window as { __solva?: unknown }).__solva), { timeout: 15_000 })
    await expect
      .poll(() => page.evaluate(() => window.__solva!.catalog.count()), { timeout: 20_000 })
      .toBe(2)
    await openShiftUi(page, 500_000)
    await selectVirtualPrinter(page)

    await scanBarcode(page, DUAL_TAX_PRODUCTS.nasi.barcode)
    await scanBarcode(page, DUAL_TAX_PRODUCTS.airBotol.barcode)

    await expect(page.getByText(/PB1 10%/)).toBeVisible({ timeout: 10_000 })
    await expect(page.getByText(/PPN 11%/)).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('definition').filter({ hasText: /33\.100/ })).toBeVisible({ timeout: 10_000 })

    await payAndFinish(page, [{ method: 'CASH', amount: 40_000 }])

    await expect
      .poll(async () => (await readPrintJobs(page)).filter((j) => j.kind === 'RECEIPT' && j.status === 'DONE').length, {
        timeout: 30_000,
      })
      .toBe(1)

    await waitOutboxAllAcked(page, 60_000)

    const persisted = await withTenant(t.tenantId, async (tx) => {
      const sales = await tx.execute<{ tax_profile: string; ppn_rate: string; pb1_rate: string }>(
        sql`SELECT tax_profile, ppn_rate::text, pb1_rate::text FROM sale`,
      )
      const lines = await tx.execute<{ tax_code: string | null; tax_alloc: number }>(
        sql`SELECT tax_code, tax_alloc FROM sale_line ORDER BY line_no`,
      )
      return { sales: sales.rows, lines: lines.rows }
    })

    expect(persisted.sales).toEqual([
      { tax_profile: 'PPN_PB1', ppn_rate: '11.0000', pb1_rate: '10.0000' },
    ])
    expect(persisted.lines).toEqual([
      { tax_code: 'PB1', tax_alloc: 2000 },
      { tax_code: 'PPN', tax_alloc: 1100 },
    ])
  })
})
