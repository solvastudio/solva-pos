import { expect, test } from '@playwright/test'
import { pairDeviceViaUi } from './helpers/device'
import {
  loginStaffPin,
  openShiftUi,
  payAndFinish,
  selectVirtualPrinter,
} from './helpers/pos'
import { F3_CASHIER_PIN, F3_CASHIER_USERNAME, createF3Tenant, pairingCodeFor } from './helpers/seed-f3'

test.use({ locale: 'id-ID' })

test('phone: full-screen search, pay, and Back does not return to payment', async ({ page }) => {
  test.setTimeout(180_000)
  const t = await createF3Tenant('phone')
  const code = await pairingCodeFor(t, t.reg1Id)

  await pairDeviceViaUi(page, t.slug, code, 'E2E HP')
  await loginStaffPin(page, F3_CASHIER_USERNAME, F3_CASHIER_PIN)
  await expect
    .poll(() => page.evaluate(() => window.__solva!.catalog.count()), { timeout: 20_000 })
    .toBe(3)
  // Without an open shift a tap on a product adds nothing.
  await expect(page).toHaveURL(/\/pos\/shift\/open/, { timeout: 20_000 })
  // Right after login, Back must not walk into the history of an earlier session: it goes to Sell.
  await page.getByRole('button', { name: 'Kembali', exact: true }).click()
  await expect(page).toHaveURL(/\/pos\/sell/)
  await page.getByRole('button', { name: /Kopi Hitam/ }).click()
  await expect(page.getByRole('alert').filter({ hasText: /^Shift belum dibuka$/ })).toBeVisible()
  await expect(page.getByText(/[1-9] item/)).toHaveCount(0)
  await page.getByRole('navigation', { name: 'Navigasi Kasir' }).getByRole('link', { name: 'Shift' }).click()

  await openShiftUi(page, 500_000)
  await selectVirtualPrinter(page)

  // Exactly one navigation is visible: the bottom bar.
  await expect(page.getByRole('navigation', { name: 'Navigasi Kasir' })).toHaveCount(1)

  // The page itself never scrolls; only <main> does.
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true)

  await page.getByLabel('Cari produk atau pindai barcode').click()
  const search = page.getByRole('dialog', { name: 'Cari produk' })
  await expect(search).toBeVisible()
  await search.getByRole('searchbox').fill('Kopi')
  await search.getByRole('button', { name: /Kopi Hitam/ }).click()
  await expect(search.getByText('×1')).toBeVisible()
  await search.getByRole('button', { name: 'Selesai', exact: true }).click()
  await expect(search).toBeHidden()

  await payAndFinish(page, [{ method: 'CASH', amount: 21_000 }])

  // The finished payment screen is not in history any more.
  await page.goBack()
  await expect(page).toHaveURL(/\/pos\/sell/)

  await page.getByLabel('Cari produk atau pindai barcode').click()
  await expect(page.getByRole('dialog', { name: 'Cari produk' })).toBeVisible()
})
