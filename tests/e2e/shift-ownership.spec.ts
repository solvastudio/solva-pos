import { expect, test } from '@playwright/test'
import { pairDeviceViaUi } from './helpers/device'
import { closeShiftUi, loginStaffPin, navPos, openShiftUi } from './helpers/pos'
import {
  F3_CASHIER_PIN,
  F3_CASHIER_USERNAME,
  F3_SUPERVISOR_PIN,
  F3_SUPERVISOR_USERNAME,
  createF3Tenant,
  pairingCodeFor,
} from './helpers/seed-f3'

test.describe('Shift ownership and closing by supervisor (BR-SHF-011/012/013)', () => {
  test('supervisor is redirected to Shift, closes cashier shift, and cashier sees the notice once', async ({ page }) => {
    const tenant = await createF3Tenant('shfown')
    const code = await pairingCodeFor(tenant, tenant.reg1Id)

    await pairDeviceViaUi(page, tenant.slug, code, 'E2E SO1')

    // Cashier signs in and opens a shift.
    await loginStaffPin(page, F3_CASHIER_USERNAME, F3_CASHIER_PIN)
    await openShiftUi(page, 200_000)

    // Lock screen and switch to supervisor via "User lain".
    await navPos(page, 'Lain')
    await page.getByRole('button', { name: /Kunci/ }).first().click()
    await page.getByRole('button', { name: 'User lain', exact: true }).click()

    // Supervisor lands on Shift, not Sell.
    await loginStaffPin(page, F3_SUPERVISOR_USERNAME, F3_SUPERVISOR_PIN)
    await expect(page).toHaveURL(/\/pos\/shift$/, { timeout: 15_000 })

    // Supervisor closes the cashier's shift.
    await closeShiftUi(page, 200_000)

    // Lock and sign back in as the cashier; the closed-by-other notice appears once.
    await navPos(page, 'Lain')
    await page.getByRole('button', { name: /Kunci/ }).first().click()
    await page.getByRole('button', { name: 'User lain', exact: true }).click()
    await loginStaffPin(page, F3_CASHIER_USERNAME, F3_CASHIER_PIN)

    await expect(page.getByText('Shift Anda sudah ditutup')).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: 'Mengerti', exact: true }).click()
    await expect(page.getByText('Shift Anda sudah ditutup')).toBeHidden({ timeout: 10_000 })
  })
})
