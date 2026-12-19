import { expect, test } from '@playwright/test'
import {
  createInvite,
  createRole,
  getTenantAuthMetadataBySlug,
  redeemInvite,
} from '../../src/modules/identity/public'
import { enableOutletTracking } from '../../src/modules/inventory/public'
import { loginAdminUi } from './helpers/admin'
import { createF3Tenant, F3_OWNER_PASSWORD, F3_STAFF_PASSWORD } from './helpers/seed-f3'

test.describe('Admin URL state, typed navigation, and stock document routes', () => {
  test('persists tabs, ?back round-trips, audit URL filters, full GR lifecycle, dirty blocker, and supplierManageGuard', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    const t = await createF3Tenant('nav-stk')
    await enableOutletTracking(t.ownerActor, t.outletId)
    const ownerEmail = `owner-${t.slug}@example.test`

    // Create a staff member with inventory.manage ONLY (no supplier.manage) to verify supplierManageGuard.
    const stockViewerRole = await createRole(t.ownerActor, {
      name: 'Stock Viewer E2E',
      permissions: ['inventory.manage'],
      discountLimitPct: 0,
    })
    const limitedEmail = `invonly-${t.slug}@example.test`
    const invite = await createInvite(t.ownerActor, {
      email: limitedEmail,
      displayName: 'Inv Only',
      roleId: stockViewerRole.id,
      outletIds: [t.outletId],
    })
    const meta = await getTenantAuthMetadataBySlug(t.slug)
    await redeemInvite({
      tenantId: t.tenantId,
      tenantSlug: t.slug,
      authOrgId: meta!.authOrgId,
      email: limitedEmail,
      code: invite.code,
      password: F3_STAFF_PASSWORD,
    })

    const ownerCtx = await browser.newContext()
    try {
      const page = await ownerCtx.newPage()
      await loginAdminUi(page, t.slug, ownerEmail, F3_OWNER_PASSWORD)

      // 1. URL tabs & canonical default tab on Settings
      await page.goto(`/${t.slug}/admin/settings`, { waitUntil: 'networkidle' })
      await page.getByRole('tab', { name: /Pajak & Biaya|Tax & Charges/i }).click()
      await expect(page).toHaveURL(new RegExp(`/${t.slug}/admin/settings\\?tab=(?:%22)?tax(?:%22)?$`))
      await page.reload({ waitUntil: 'networkidle' })
      await expect(page.getByRole('tab', { name: /Pajak & Biaya|Tax & Charges/i })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      await page.getByRole('tab', { name: /Umum|General/i }).click()
      await expect(page).toHaveURL(new RegExp(`/${t.slug}/admin/settings$`))

      // 2. ?back round-trip on Catalog list -> Product detail -> Back
      await page.goto(`/${t.slug}/admin/catalog`, { waitUntil: 'networkidle' })
      const catalogSearch = page.getByPlaceholder(/Search|Cari/i).first()
      await catalogSearch.fill('Kopi')
      await catalogSearch.press('Enter')
      await expect(page).toHaveURL(/[?&]q=/)
      await page.getByRole('link', { name: /Kopi Hitam/i }).first().click()
      await expect(page).toHaveURL(new RegExp(`/${t.slug}/admin/catalog/${t.productIds.kopi.productId}.*back=`))
      await page.getByRole('link', { name: /Kembali|Back/i }).first().click()
      await expect(page).toHaveURL(new RegExp(`/${t.slug}/admin/catalog\\?q=`))

      // 3. Audit URL filters survive reload
      await page.goto(`/${t.slug}/admin/audit`, { waitUntil: 'networkidle' })
      await page.getByLabel(/Cari|Search/i).fill('Kopi')
      await page.getByLabel(/Cari|Search/i).press('Enter')
      await expect(page).toHaveURL(new RegExp(`/${t.slug}/admin/audit\\?search=`))
      await page.reload({ waitUntil: 'networkidle' })
      await expect(page.getByLabel(/Cari|Search/i)).toHaveValue('Kopi')

      // 4. Stock documents index redirects to receipts & renders NavTabs
      await page.goto(`/${t.slug}/admin/stock/documents`, { waitUntil: 'networkidle' })
      await expect(page).toHaveURL(new RegExp(`/${t.slug}/admin/stock/documents/receipts$`))
      await expect(page.getByRole('link', { name: /Transfer|Transfers/i })).toBeVisible()

      // 5. GR lifecycle: new -> Save draft -> replace to /edit -> Post -> replace to detail
      await page.getByRole('link', { name: /GR baru|New receipt/i }).click()
      await expect(page).toHaveURL(new RegExp(`/${t.slug}/admin/stock/documents/receipts/new`))
      await expect(page.getByRole('button', { name: /Posting penerimaan|Post receipt/i })).toHaveCount(0)

      // The list stays on screen until the form loads, and its outlet filter has the same id.
      await expect(page.getByRole('heading', { level: 1 })).toContainText(/Penerimaan barang baru|New goods receipt/i)
      await page.locator('#gr-outlet').click()
      await page.getByRole('option', { name: /Outlet 01|OUT01/i }).first().click()
      const invInput = page.locator('#gr-inv-no')
      await invInput.click()
      await invInput.fill('INV-E2E-001')
      await expect(invInput).toHaveValue('INV-E2E-001')

      // Pick first SKU line, qty 2, unit cost 10000
      await page.locator('[id^="gr-sku-"]').first().click()
      // The item picker is a dialog with one button per SKU; clicking a row picks it and closes the dialog.
      await page.getByRole('dialog').getByRole('button', { name: /Kopi Hitam/i }).first().click()
      const qtyInput = page.locator('[id^="gr-qty-"]').first()
      await qtyInput.fill('2')
      await qtyInput.press('Tab')
      const unitInput = page.locator('[id^="gr-unit-"]').first()
      await unitInput.fill('10000')
      await unitInput.press('Tab')

      await page.getByRole('button', { name: /Simpan draft|Save draft/i }).click()
      await page.waitForURL(new RegExp(`/${t.slug}/admin/stock/documents/receipts/[0-9a-f-]+/edit`))
      await expect(page.getByRole('heading', { level: 1 })).toContainText(/Ubah draft|Edit draft/i)
      const editUrl = page.url()
      const grId = editUrl.match(/\/receipts\/([0-9a-f-]+)\/edit/)![1]!

      const postBtn = page.getByRole('button', { name: /Posting penerimaan|Post receipt/i })
      await expect(postBtn).toBeVisible()
      await postBtn.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: /Posting penerimaan|Post receipt/i }).click()

      await page.waitForURL(new RegExp(`/${t.slug}/admin/stock/documents/receipts/${grId}(?:\\?|$)`), {
        timeout: 10_000,
      })
      await expect(page.getByRole('link', { name: /Buat Penyesuaian GR|Create GR adjustment/i })).toBeVisible()

      // 6. Visiting /edit on a POSTED GR shows toast and redirects to detail
      await page.goto(`/${t.slug}/admin/stock/documents/receipts/${grId}/edit`, {
        waitUntil: 'networkidle',
      })
      await expect(page).toHaveURL(new RegExp(`/${t.slug}/admin/stock/documents/receipts/${grId}$`))
      await expect(page.getByRole('status').last()).toContainText(/bukan draft|no longer a draft/i)

      // 7. GR adjustment prefill link from posted GR detail
      await page.getByRole('link', { name: /Buat Penyesuaian GR|Create GR adjustment/i }).click()
      await expect(page).toHaveURL(
        new RegExp(`/${t.slug}/admin/stock/documents/gr-adjustments/new\\?.*goodsReceiptId=${grId}`),
      )

      // 8. Unknown stock doc UUID renders NotFound inside admin shell
      await page.goto(
        `/${t.slug}/admin/stock/documents/receipts/00000000-0000-4000-8000-000000000000`,
        { waitUntil: 'networkidle' },
      )
      await expect(page.getByRole('heading', { level: 1 })).toContainText(/tidak ditemukan|not found/i)

      // 9. Dirty blocker prevents accidental loss on unsaved edits
      await page.goto(`/${t.slug}/admin/stock/documents/receipts/new`, { waitUntil: 'networkidle' })
      const dirtyInv = page.locator('#gr-inv-no')
      await dirtyInv.click()
      await dirtyInv.fill('INV-DIRTY-CHECK')
      await expect(dirtyInv).toHaveValue('INV-DIRTY-CHECK')
      await page.getByRole('link', { name: /Kembali|Back/i }).first().click()
      const dirtyDialog = page.getByRole('alertdialog')
      await expect(dirtyDialog).toBeVisible()
      await dirtyDialog.getByRole('button', { name: /Tetap di halaman ini|Stay on this page/i }).click()
      await expect(page).toHaveURL(new RegExp(`/${t.slug}/admin/stock/documents/receipts/new`))
      await expect(page.locator('#gr-inv-no')).toHaveValue('INV-DIRTY-CHECK')

      await page.getByRole('link', { name: /Kembali|Back/i }).first().click()
      await page.getByRole('button', { name: /Buang perubahan|Discard changes|Keluar|Leave/i }).click()
      await expect(page).toHaveURL(new RegExp(`/${t.slug}/admin/stock/documents/receipts$`))
    } finally {
      await ownerCtx.close()
    }

    // 10. supplierManageGuard redirects member without supplier.manage from /suppliers/new back to /suppliers
    const limitedCtx = await browser.newContext()
    try {
      const page = await limitedCtx.newPage()
      await loginAdminUi(page, t.slug, limitedEmail, F3_STAFF_PASSWORD)
      await page.goto(`/${t.slug}/admin/stock/documents/suppliers`, { waitUntil: 'networkidle' })
      await expect(page).toHaveURL(new RegExp(`/${t.slug}/admin/stock/documents/suppliers$`))
      await expect(page.getByRole('link', { name: /Tambah supplier|Add supplier/i })).toHaveCount(0)

      await page.goto(`/${t.slug}/admin/stock/documents/suppliers/new`, { waitUntil: 'networkidle' })
      await expect(page).toHaveURL(new RegExp(`/${t.slug}/admin/stock/documents/suppliers$`))
    } finally {
      await limitedCtx.close()
    }
  })
})
