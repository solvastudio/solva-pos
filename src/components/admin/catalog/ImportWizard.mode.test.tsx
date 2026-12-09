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
})
