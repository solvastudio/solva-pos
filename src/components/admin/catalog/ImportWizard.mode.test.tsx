// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { ImportWizard } from './ImportWizard'

const previewMock = vi.fn()
const commitMock = vi.fn()

vi.mock('~/functions/catalog/catalog-import.fn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/functions/catalog/catalog-import.fn')>()
  return {
    ...actual,
    previewImportFn: (...args: unknown[]) => previewMock(...args),
    commitImportFn: (...args: unknown[]) => commitMock(...args),
  }
})

function renderWizard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ImportWizard tenantSlug="acme" canImportCatalog={true} />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

async function pasteCsv(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.type(screen.getByLabelText('Or paste CSV content'), text)
}

describe('ImportWizard mode choice and auto-code UI (BR-CAT-037, BR-CAT-051)', () => {
  beforeEach(async () => {
    await changeLocale('en-US')
    previewMock.mockReset()
    commitMock.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it('has no default mode and blocks the preview with a field error until one is chosen', async () => {
    const user = userEvent.setup()
    renderWizard()

    const radios = screen.getAllByRole('radio') as HTMLElement[]
    expect(radios).toHaveLength(2)
    expect(radios.every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true)

    await pasteCsv(user, 'product_code\nKP-1')
    await user.click(screen.getByRole('button', { name: 'Validate & preview' }))

    expect(screen.getByText('Choose an import mode.')).toBeTruthy()
    expect(previewMock).not.toHaveBeenCalled()

    previewMock.mockResolvedValue({
      ok: true,
      data: { valid: true, token: 't', warnings: [], errors: [], totalErrors: 0, summary: {} },
    })
    await user.click(screen.getByRole('radio', { name: 'Add (new data)' }))
    expect(screen.queryByText('Choose an import mode.')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Validate & preview' }))
    expect(previewMock).toHaveBeenCalledTimes(1)
    expect(previewMock.mock.calls[0]![0].data).toMatchObject({ kind: 'catalog', mode: 'add' })
  })

  it('shows the auto-code guide only for Catalog in Add mode', async () => {
    const user = userEvent.setup()
    renderWizard()
    expect(screen.queryByText(/leave product_code and sku_code empty/i)).toBeNull()
    await user.click(screen.getByRole('radio', { name: 'Add (new data)' }))
    expect(screen.getByText(/leave product_code and sku_code empty/i)).toBeTruthy()
    await user.click(screen.getByRole('radio', { name: 'Update (existing data)' }))
    expect(screen.queryByText(/leave product_code and sku_code empty/i)).toBeNull()
  })

  it('shows the auto-code count on a valid preview and the final codes after commit', async () => {
    const user = userEvent.setup()
    previewMock.mockResolvedValue({
      ok: true,
      data: {
        valid: true,
        token: 'tok',
        warnings: [],
        errors: [],
        totalErrors: 0,
        summary: { product: { create: 2, update: 0, unchanged: 0 } },
        autoCodeCount: 2,
      },
    })
    commitMock.mockResolvedValue({
      ok: true,
      data: {
        version: 5,
        versionBumped: true,
        created: { product: 2 },
        updated: {},
        unchanged: {},
        autoCodes: [
          { name: 'Kopi Susu', code: 'KOPI-0001' },
          { name: 'Kaos Polos', code: 'KAOS-0001' },
        ],
      },
    })
    renderWizard()
    await user.click(screen.getByRole('radio', { name: 'Add (new data)' }))
    await pasteCsv(user, 'product_code\nKP-1')
    await user.click(screen.getByRole('button', { name: 'Validate & preview' }))

    expect(await screen.findByText('2 products will get an automatic code when the import is applied.')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Apply import' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Apply import' }))

    expect(await screen.findByText('Automatic codes created')).toBeTruthy()
    expect(screen.getByText('Kopi Susu → KOPI-0001')).toBeTruthy()
    expect(screen.getByText('Kaos Polos → KAOS-0001')).toBeTruthy()
  })

  it('shows the mode mismatch hint on an invalid preview', async () => {
    const user = userEvent.setup()
    previewMock.mockResolvedValue({
      ok: true,
      data: {
        valid: false,
        warnings: [],
        errors: [
          { row: 2, column: 'product_code', code: 'PRODUCT_EXISTS', messageKey: 'import.error.productExists' },
        ],
        totalErrors: 1,
        summary: {},
        modeMismatch: { mode: 'add', rowCount: 12 },
      },
    })
    renderWizard()
    await user.click(screen.getByRole('radio', { name: 'Add (new data)' }))
    await pasteCsv(user, 'product_code\nKP-1')
    await user.click(screen.getByRole('button', { name: 'Validate & preview' }))

    expect(await screen.findByText(/12 row\(s\) do not fit "Add" mode/)).toBeTruthy()
    expect(screen.getByText('This product code already exists. Use "Update" mode to change it.')).toBeTruthy()
  })

  it('shows the causes and hides the change counts on an invalid preview', async () => {
    const user = userEvent.setup()
    previewMock.mockResolvedValue({
      ok: true,
      data: {
        valid: false,
        warnings: [],
        errors: [],
        totalErrors: 5000,
        summary: { product: { create: 0, update: 0, unchanged: 0 } },
        errorGroups: [
          {
            column: 'base_uom',
            messageKey: 'import.error.unitMissing',
            params: { unit: 'pcs' },
            rowCount: 5000,
            exampleRows: [2, 3, 4],
          },
        ],
      },
    })
    renderWizard()
    await user.click(screen.getByRole('radio', { name: 'Add (new data)' }))
    await pasteCsv(user, 'product_code\nKP-1')
    await user.click(screen.getByRole('button', { name: 'Validate & preview' }))

    expect(await screen.findByText(/Unit "pcs" does not exist yet/)).toBeTruthy()
    expect(screen.getByText('Rows: 5,000 · Column: base_uom · Example rows: 2, 3, 4')).toBeTruthy()
    expect(screen.queryByText('Create: 0')).toBeNull()
  })

  it('formats large counts and drops the busy-hour advice when no device is active', async () => {
    const user = userEvent.setup()
    previewMock.mockResolvedValue({
      ok: true,
      data: {
        valid: true,
        token: 't',
        warnings: [],
        errors: [],
        totalErrors: 0,
        summary: { sku: { create: 23012, update: 0, unchanged: 0 } },
        syncWarning: { changeCount: 23012, activeDeviceCount: 0 },
      },
    })
    renderWizard()
    await user.click(screen.getByRole('radio', { name: 'Add (new data)' }))
    await pasteCsv(user, 'product_code\nKP-1')
    await user.click(screen.getByRole('button', { name: 'Validate & preview' }))

    expect(await screen.findByText('This import changes 23,012 records.')).toBeTruthy()
    expect(screen.getByText('Create: 23,012')).toBeTruthy()
  })

  it('shows only the biggest causes and says how many there are', async () => {
    const user = userEvent.setup()
    previewMock.mockResolvedValue({
      ok: true,
      data: {
        valid: false,
        warnings: [],
        errors: [],
        totalErrors: 51,
        summary: {},
        errorGroups: Array.from({ length: 51 }, (_, i) => ({
          column: 'base_uom',
          messageKey: 'import.error.unitMissing',
          params: { unit: `u${i}` },
          rowCount: 1,
          exampleRows: [i + 2],
        })),
      },
    })
    renderWizard()
    await user.click(screen.getByRole('radio', { name: 'Add (new data)' }))
    await pasteCsv(user, 'product_code\nKP-1')
    await user.click(screen.getByRole('button', { name: 'Validate & preview' }))

    expect(await screen.findByText('Showing 50 of 51 causes. The error file has every row.')).toBeTruthy()
    expect(screen.getAllByText(/does not exist yet/)).toHaveLength(50)
  })
})

describe('ImportWizard auto barcode option (BR-CAT-062)', () => {
  beforeEach(async () => {
    await changeLocale('en-US')
    previewMock.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it('is unchecked by default and sends nothing extra', async () => {
    previewMock.mockResolvedValue({ ok: false, errorKey: 'admin.import.previewExpired' })
    const user = userEvent.setup()
    renderWizard()

    const box = screen.getByRole('checkbox', {
      name: 'Create internal barcodes for items without a barcode',
    })
    expect(box.getAttribute('aria-checked')).toBe('false')

    await user.click(screen.getByRole('radio', { name: 'Add (new data)' }))
    await pasteCsv(user, 'product_code\nKP-1')
    await user.click(screen.getByRole('button', { name: 'Validate & preview' }))

    expect(previewMock).toHaveBeenCalledTimes(1)
    const [{ data }] = previewMock.mock.calls[0] as [{ data: Record<string, unknown> }]
    expect(data.generateBarcodes).toBeUndefined()
  })

  it('sends the option and shows how many barcodes will be created', async () => {
    previewMock.mockResolvedValue({
      ok: true,
      data: {
        valid: true,
        token: 'token-1',
        warnings: [],
        errors: [],
        totalErrors: 0,
        summary: {},
        generatedBarcodeCount: 3,
        barcodeSkippedSkuCount: 1,
      },
    })
    const user = userEvent.setup()
    renderWizard()

    await user.click(screen.getByRole('radio', { name: 'Add (new data)' }))
    await user.click(
      screen.getByRole('checkbox', { name: 'Create internal barcodes for items without a barcode' }),
    )
    await pasteCsv(user, 'product_code\nKP-1')
    await user.click(screen.getByRole('button', { name: 'Validate & preview' }))

    expect(
      await screen.findByText('3 internal barcodes will be created when the import is applied.'),
    ).toBeTruthy()
    expect(
      screen.getByText('1 SKU skipped because it is an F&B menu item or inactive.'),
    ).toBeTruthy()
    const [{ data }] = previewMock.mock.calls[0] as [{ data: Record<string, unknown> }]
    expect(data.generateBarcodes).toBe(true)
  })
})
