import { expect, test } from '@playwright/test'
import { pairDeviceViaUi } from './helpers/device'
import { loginStaffPin, openShiftUi, payAndFinish, scanBarcode } from './helpers/pos'
import {
  F3_CASHIER_USERNAME,
  F3_CASHIER_PIN,
  F3_PRODUCTS,
  createF3Tenant,
  pairingCodeFor,
} from './helpers/seed-f3'

test.use({ locale: 'id-ID' })

test.describe('F3 barcode lookup (FR-POS-017)', () => {
  test('typed barcode with a leading zero + Enter adds the item; unknown digits show a message', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    const t = await createF3Tenant('f3bk1')
    const code = await pairingCodeFor(t, t.reg1Id)
    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    await pairDeviceViaUi(page, t.slug, code, 'E2E Kasir BK1')
    await loginStaffPin(page, F3_CASHIER_USERNAME, F3_CASHIER_PIN)
    await page.waitForFunction(() => Boolean((window as { __solva?: unknown }).__solva), {
      timeout: 15_000,
    })
    await expect
      .poll(() => page.evaluate(() => window.__solva!.catalog.count()), { timeout: 20_000 })
      .toBe(3)
    await openShiftUi(page, 500_000)

    const search = page.getByLabel('Cari produk atau pindai barcode')

    // Human typing (slow, not a wedge burst): GTIN-14 spelling of the seeded EAN-13 barcode.
    await search.click()
    await page.keyboard.type(`0${F3_PRODUCTS.teh.barcode}`, { delay: 80 })
    await page.keyboard.press('Enter')
    await expect(search).toHaveValue('')

    // Unknown 13-digit code typed by hand.
    await search.click()
    await page.keyboard.type('8990000000097', { delay: 80 })
    await page.keyboard.press('Enter')
    await expect(page.getByText('Barcode tidak dikenal.')).toBeVisible()
    await page.keyboard.press('Control+A')
    await page.keyboard.press('Backspace')

    // Wedge scan must add exactly one line even though Enter is also handled by the search box.
    await scanBarcode(page, F3_PRODUCTS.teh.barcode)

    // 2 x Teh Tarik (12.000 + tax) = 26.640: proves both adds landed once each.
    await payAndFinish(page, [{ method: 'CASH', amount: 30_000 }])
    await ctx.close()
  })
})
