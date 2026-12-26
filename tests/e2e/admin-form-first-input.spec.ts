import { expect, test } from '@playwright/test'
import { loginAdminUi } from './helpers/admin'
import { createF3Tenant, F3_OWNER_PASSWORD } from './helpers/seed-f3'

// Only a real browser can show this: it runs React between the capture and bubble listeners of an input
// event, which jsdom does not do.
test('keeps the first input of an untouched form and counts it as an unsaved change', async ({ page }) => {
  const t = await createF3Tenant('first-input')
  await loginAdminUi(page, t.slug, `owner-${t.slug}@example.test`, F3_OWNER_PASSWORD)
  await page.goto(`/${t.slug}/admin/stock/documents/suppliers/new`, { waitUntil: 'networkidle' })
  const name = page.locator('#sup-name')
  // Wait for hydration, so the input below reaches React.
  await page.waitForFunction(() => {
    const input = document.querySelector('#sup-name')
    return input !== null && Object.keys(input).some((key) => key.startsWith('__react'))
  })

  // No click or key press first, like a paste from the context menu or an autofill.
  await name.fill('PT Tempel')
  await expect(name).toHaveValue('PT Tempel')

  await page.getByRole('button', { name: /^(Batal|Cancel)$/ }).click()
  await expect(page.getByRole('dialog').or(page.getByRole('alertdialog'))).toBeVisible()
  await expect(page).toHaveURL(/suppliers\/new/)
})
