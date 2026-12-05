import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { toMoney } from '../../src/lib/kernel'
import { createCategory, createProduct, createUom, setPrice } from '../../src/modules/catalog/public'
import { createThreeOutletE2eTenant } from '../../scripts/bench/seed-catalog'
import { loginAdminUi } from './helpers/admin'

test.describe('Catalog CSV streaming export dialog (BR-CAT-041)', () => {
  test('Owner exports prices.csv from the catalog page with UTF-8 BOM and English matrix headers', async ({
    browser,
  }) => {
    test.setTimeout(90_000)
    const ownerPassword = 'SolvaE2eOwner#123!'
    const tenant = await createThreeOutletE2eTenant('f2exp', { ownerPassword })
    const cat = await createCategory(tenant.actor, { name: 'Minuman' })
    const pcs = await createUom(tenant.actor, { code: 'pcs', name: 'Pieces', allowFraction: false })
    const kopi = await createProduct(tenant.actor, {
      categoryId: cat.id,
      code: 'KP-100',
      name: 'Kopi Aren',
      productType: 'RETAIL',
      hasVariants: false,
      baseUomId: pcs.id,
    })
    await setPrice(tenant.actor, {
      skuId: kopi.skus[0]!.id,
      uomId: pcs.id,
      outletId: null,
      price: toMoney(18000),
    })

    const ctx = await browser.newContext({ acceptDownloads: true })
    try {
      const page = await ctx.newPage()
      await loginAdminUi(page, tenant.slug, tenant.ownerEmail, ownerPassword)
      await page.goto(`/${tenant.slug}/admin/catalog`, { waitUntil: 'networkidle' })

      await page.getByRole('button', { name: /Export CSV|Ekspor CSV/i }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()

      await dialog.getByRole('radio', { name: /Prices \(prices\.csv\)|Harga \(prices\.csv\)/i }).click()
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        dialog.getByRole('button', { name: /Download|Unduh/i }).click(),
      ])

      expect(download.suggestedFilename()).toMatch(
        new RegExp(`^solva-prices-${tenant.slug}-\\d{8}\\.csv$`),
      )
      const filePath = await download.path()
      expect(filePath).toBeTruthy()
      const content = await readFile(filePath!, 'utf8')
      expect(content.charCodeAt(0)).toBe(0xfeff)
      expect(content).toContain('sku_code,uom,product_name,variant_label,default_price')
      expect(content).toContain('KP-100,pcs,Kopi Aren,,18000')
    } finally {
      await ctx.close()
    }
  })
})
