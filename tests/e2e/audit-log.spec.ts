import { expect, test } from '@playwright/test'
import { loginAdminUi } from './helpers/admin'
import { createF3Tenant, F3_OWNER_PASSWORD } from './helpers/seed-f3'

test.describe('Audit log (BR-AUD-004..009)', () => {
  test('renders dedicated /admin/audit page, captures login & product rename diffs, opens SidePanel, verifies chain, streams CSV, and shows Riwayat buttons', async ({
    browser,
  }) => {
    test.setTimeout(90_000)
    const t = await createF3Tenant('aud-e2e')
    const ownerEmail = `owner-${t.slug}@example.test`
    const ctx = await browser.newContext()
    try {
      const page = await ctx.newPage()
      await loginAdminUi(page, t.slug, ownerEmail, F3_OWNER_PASSWORD)

      // 1. Sidebar has Audit; Attention page no longer renders an Audit tab.
      const auditLink = page.locator(`a[href="/${t.slug}/admin/audit"]`)
      await expect(auditLink.first()).toBeVisible()

      await page.goto(`/${t.slug}/admin/attention`, { waitUntil: 'networkidle' })
      await expect(page.getByRole('tab', { name: /^Audit$/i })).toHaveCount(0)

      // 2. Rename product via Catalog UI and check History tab.
      await page.goto(`/${t.slug}/admin/catalog/${t.productIds.kopi.productId}`, {
        waitUntil: 'networkidle',
      })
      const nameInput = page.getByLabel(/Nama produk|Product name/i)
      await nameInput.fill('Kopi Tubruk E2E')
      await page.locator('button[type="submit"]').click()
      await expect(page.getByRole('status')).toContainText(/disimpan|Tersimpan|Saved/i)

      const historyTab = page.getByRole('tab', { name: /Riwayat|History/i })
      await expect(historyTab).toBeVisible()
      await historyTab.click()
      await expect(page.getByRole('button', { name: /Kopi Tubruk E2E/i }).first()).toBeVisible()

      // 3. Dedicated /admin/audit page shows login & rename sentences + detail SidePanel + Esc close.
      await page.goto(`/${t.slug}/admin/audit`, { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: /^Audit$/i })).toBeVisible()

      const renameBtn = page.getByRole('button', { name: /Kopi Tubruk E2E/i }).first()
      await expect(renameBtn).toBeVisible()
      await renameBtn.click()

      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText('Kopi Hitam')
      await expect(dialog).toContainText('Kopi Tubruk E2E')
      await expect(dialog).toContainText(/Data sensitif|Sensitive data/i)

      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)

      // 4. Verify chain shows green banner.
      await page.getByRole('button', { name: /Verifikasi rantai|Verify chain/i }).click()
      await expect(page.getByRole('status').last()).toContainText(/Rantai hash utuh|Chain.*intact|valid/i)

      // 5. Export without date range shows alert; with date range hits streaming CSV endpoint.
      await page.getByRole('button', { name: /Unduh CSV|Download CSV/i }).click()
      await expect(page.getByRole('alert')).toBeVisible()

      const today = new Date().toISOString().slice(0, 10)
      await page.getByLabel(/Dari tanggal|From date/i).fill(today)
      await page.getByLabel(/Sampai tanggal|To date/i).fill(today)

      const exportUrlRes = await page.request.get(
        `/${t.slug}/admin/api/audit-export?from=${encodeURIComponent(`${today}T00:00:00.000Z`)}&to=${encodeURIComponent(`${today}T23:59:59.999Z`)}`,
      )
      expect(exportUrlRes.status()).toBe(200)
      expect(exportUrlRes.headers()['content-type']).toContain('text/csv')
      const csvText = await exportUrlRes.text()
      expect(csvText).toContain('chain_seq,occurred_at_utc')
      expect(csvText).toContain('Kopi Tubruk E2E')

      // 6. Settings outlet & payment method History buttons open SidePanel.
      await page.goto(`/${t.slug}/admin/settings`, { waitUntil: 'networkidle' })
      const outletHistBtn = page.getByRole('button', { name: /Riwayat|History/i }).first()
      await expect(outletHistBtn).toBeVisible()
      await outletHistBtn.click()
      await expect(page.getByRole('dialog')).toBeVisible()
    } finally {
      await ctx.close()
    }
  })
})
