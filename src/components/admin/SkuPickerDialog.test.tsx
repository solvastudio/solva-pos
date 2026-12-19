// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import type { SkuPickerOption, SkuPickerPage } from '~/modules/catalog/shared'
import { SkuPickerDialog, type SkuPickerDialogProps } from './SkuPickerDialog'

function opt(over: Partial<SkuPickerOption> & { skuId: string }): SkuPickerOption {
  return {
    skuCode: over.skuId.toUpperCase(),
    variantLabel: null,
    productId: `p-${over.skuId}`,
    productName: `Product ${over.skuId}`,
    productType: 'RETAIL',
    trackStock: true,
    taxable: true,
    baseUomId: 'u-pcs',
    baseUomCode: 'pcs',
    uoms: [{ uomId: 'u-pcs', uomCode: 'pcs', factor: '1', isBase: true }],
    hasDormantRecipe: false,
    ...over,
  }
}

const KOPI = opt({ skuId: 'a', productName: 'Kopi Susu', skuCode: 'KOPI-1' })
const GULA = opt({ skuId: 'b', productName: 'Gula Aren', skuCode: 'GULA-1', variantLabel: 'Kemasan 1 kg' })
const TEH = opt({ skuId: 'c', productName: 'Teh Tarik', skuCode: 'TEH-1', trackStock: false })

function page(items: SkuPickerOption[], over: Partial<SkuPickerPage> = {}): SkuPickerPage {
  return { items, hasMore: false, exactSkuId: null, ...over }
}

type FetchPage = SkuPickerDialogProps['fetchPage']

function Harness(props: Partial<SkuPickerDialogProps> & { fetchPage: FetchPage }) {
  const [open, setOpen] = useState(true)
  return (
    <SkuPickerDialog
      open={open}
      onOpenChange={setOpen}
      title="Pick items"
      mode="multi"
      queryKey={['test', 'picker']}
      onConfirm={() => undefined}
      {...props}
    />
  )
}

function renderDialog(props: Partial<SkuPickerDialogProps> & { fetchPage: FetchPage }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <Harness {...props} />
    </QueryClientProvider>,
  )
}

describe('SkuPickerDialog', () => {
  beforeEach(async () => {
    await changeLocale('en-US')
  })
  afterEach(() => {
    cleanup()
  })

  it('lists the first page with variant, code, unit and badges, and has no axe violations', async () => {
    const fetchPage = vi.fn<FetchPage>(async () => page([KOPI, GULA, TEH]))
    renderDialog({ fetchPage })

    expect(await screen.findByText('Kopi Susu')).toBeTruthy()
    expect(screen.getByText(/Kemasan 1 kg/)).toBeTruthy()
    expect(screen.getByText('KOPI-1 · pcs')).toBeTruthy()
    expect(screen.getByText('Stock not tracked')).toBeTruthy()
    expect(fetchPage).toHaveBeenCalledWith({ search: '', offset: 0 })

    const axeRes = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
    expect(axeRes.violations).toEqual([])
  })

  it('multi mode: ticks rows and confirms all of them, then closes', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    renderDialog({ fetchPage: async () => page([KOPI, GULA]), onConfirm })

    await screen.findByText('Kopi Susu')
    const add = screen.getByRole('button', { name: /^Add \(0\)$/ })
    expect(add.hasAttribute('disabled')).toBe(true)

    await user.click(screen.getByRole('checkbox', { name: 'Kopi Susu (KOPI-1)' }))
    // Clicking the text of a row toggles it too.
    await user.click(screen.getByText('Gula Aren'))
    expect(screen.getByText('2 selected')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Add (2)' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onConfirm.mock.calls[0]![0].map((o: SkuPickerOption) => o.skuId)).toEqual(['a', 'b'])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('single mode: clicking a row picks it and closes without a confirm button', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    renderDialog({ fetchPage: async () => page([KOPI, GULA]), mode: 'single', onConfirm })

    await user.click(await screen.findByText('Gula Aren'))
    expect(onConfirm).toHaveBeenCalledWith([GULA])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('sends the typed text to the server after the debounce', async () => {
    const user = userEvent.setup()
    const fetchPage = vi.fn<FetchPage>(async () => page([KOPI]))
    renderDialog({ fetchPage })

    await screen.findByText('Kopi Susu')
    await user.type(screen.getByRole('textbox', { name: 'Search items' }), 'kopi')
    await waitFor(() => expect(fetchPage).toHaveBeenLastCalledWith({ search: 'kopi', offset: 0 }))
  })

  it('loads the next page with the next offset', async () => {
    const user = userEvent.setup()
    const fetchPage = vi.fn<FetchPage>(async ({ offset }) =>
      offset === 0 ? page([KOPI], { hasMore: true }) : page([GULA]),
    )
    renderDialog({ fetchPage })

    await screen.findByText('Kopi Susu')
    await user.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('Gula Aren')).toBeTruthy()
    expect(fetchPage).toHaveBeenCalledWith({ search: '', offset: 50 })
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })

  it('locks taken SKUs when lockTaken is set and keeps them pickable otherwise', async () => {
    const taken = new Set(['a'])
    const { unmount } = renderDialog({ fetchPage: async () => page([KOPI]), takenSkuIds: taken, lockTaken: true })
    const locked = await screen.findByRole('checkbox', { name: 'Kopi Susu (KOPI-1)' })
    expect(locked.hasAttribute('disabled') || locked.getAttribute('data-disabled') !== null).toBe(true)
    expect(screen.getByText('Already added')).toBeTruthy()
    unmount()

    renderDialog({ fetchPage: async () => page([KOPI]), takenSkuIds: taken, lockTaken: false })
    const open = await screen.findByRole('checkbox', { name: 'Kopi Susu (KOPI-1)' })
    expect(open.hasAttribute('disabled')).toBe(false)
    expect(screen.getByText('Already added')).toBeTruthy()
  })

  it('refuses to tick more rows than maxSelectable and shows the remaining count', async () => {
    const user = userEvent.setup()
    renderDialog({ fetchPage: async () => page([KOPI, GULA]), maxSelectable: 1 })

    await screen.findByText('Kopi Susu')
    expect(screen.getByText('0 selected, 1 left')).toBeTruthy()
    await user.click(screen.getByRole('checkbox', { name: 'Kopi Susu (KOPI-1)' }))
    expect(screen.getByText('1 selected, 0 left')).toBeTruthy()
    await user.click(screen.getByRole('checkbox', { name: 'Gula Aren (GULA-1)' }))
    expect(screen.getByText('At most 1 items.')).toBeTruthy()
    expect(screen.getByText('1 selected, 0 left')).toBeTruthy()
  })

  it('asks before discarding ticked rows and keeps them when the user continues', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    renderDialog({ fetchPage: async () => page([KOPI, GULA]), onConfirm })

    await user.click(await screen.findByRole('checkbox', { name: 'Kopi Susu (KOPI-1)' }))
    await user.keyboard('{Escape}')
    const alert = await screen.findByRole('alertdialog')
    expect(within(alert).getByText('Discard 1 selections?')).toBeTruthy()

    await user.click(within(alert).getByRole('button', { name: 'Keep choosing' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(screen.getByText('1 selected')).toBeTruthy()

    await user.keyboard('{Escape}')
    await user.click(await within(await screen.findByRole('alertdialog')).findByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('closes at once when nothing is ticked', async () => {
    const user = userEvent.setup()
    renderDialog({ fetchPage: async () => page([KOPI]) })
    await screen.findByText('Kopi Susu')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('ticks the SKU of a scanned barcode on Enter, clears the box and queues back-to-back scans', async () => {
    const user = userEvent.setup()
    const fetchPage = vi.fn<FetchPage>(async ({ search }) => {
      if (search === '8991001000002') return page([KOPI], { exactSkuId: 'a' })
      if (search === 'GULA-BC1') return page([GULA], { exactSkuId: 'b' })
      return page([KOPI, GULA])
    })
    renderDialog({ fetchPage })
    await screen.findByText('Kopi Susu')

    const box = screen.getByRole('textbox', { name: 'Search items' })
    await user.type(box, '8991001000002{Enter}')
    await user.type(box, 'GULA-BC1{Enter}')

    await waitFor(() => expect(screen.getByText('2 selected')).toBeTruthy())
    expect((box as HTMLInputElement).value).toBe('')
    expect(screen.getByRole('checkbox', { name: 'Kopi Susu (KOPI-1)' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('checkbox', { name: 'Gula Aren (GULA-1)' }).getAttribute('aria-checked')).toBe('true')

    // Scanning the same SKU again does not add anything.
    await user.type(box, '8991001000002{Enter}')
    expect(await screen.findByText('Kopi Susu is already selected')).toBeTruthy()
    expect(screen.getByText('2 selected')).toBeTruthy()
  })

  it('leaves a plain word search alone on Enter', async () => {
    const user = userEvent.setup()
    const fetchPage = vi.fn<FetchPage>(async () => page([KOPI]))
    renderDialog({ fetchPage })
    await screen.findByText('Kopi Susu')

    const box = screen.getByRole('textbox', { name: 'Search items' })
    await user.type(box, 'kopi{Enter}')

    expect((box as HTMLInputElement).value).toBe('kopi')
    await waitFor(() => expect(fetchPage).toHaveBeenCalledWith({ search: 'kopi', offset: 0 }))
    // One search call from the debounce only; the scan path would add a second one for the same text.
    expect(fetchPage.mock.calls.filter(([a]) => a.search === 'kopi')).toHaveLength(1)
  })

  it('reports an unknown barcode and calls onUnknownScan for 8-14 digit text', async () => {
    const user = userEvent.setup()
    const onUnknownScan = vi.fn()
    renderDialog({
      fetchPage: async ({ search }) => (search === '' ? page([KOPI]) : page([])),
      onUnknownScan,
    })
    await screen.findByText('Kopi Susu')

    await user.type(screen.getByRole('textbox', { name: 'Search items' }), '8991001000099{Enter}')
    expect(await screen.findByText('Barcode 8991001000099 is not in this list')).toBeTruthy()
    expect(onUnknownScan).toHaveBeenCalledWith('8991001000099')
  })

  it('shows an error with a retry button and keeps working after the retry succeeds', async () => {
    const user = userEvent.setup()
    let calls = 0
    const fetchPage = vi.fn<FetchPage>(async () => {
      calls += 1
      if (calls === 1) throw new Error('network')
      return page([KOPI])
    })
    renderDialog({ fetchPage })

    expect(await screen.findByText('Could not load items')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Kopi Susu')).toBeTruthy()
  })

  it('shows the empty state when nothing matches', async () => {
    renderDialog({ fetchPage: async () => page([]) })
    expect(await screen.findByText('No matching items')).toBeTruthy()
  })
})
