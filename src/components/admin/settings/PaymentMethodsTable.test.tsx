// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PaymentMethodsTable } from '~/components/admin/settings/PaymentMethodsTable'
import type { PaymentMethodView, SavePaymentMethodInput } from '~/modules/identity/shared'
import '~/i18n'

afterEach(() => {
  cleanup()
})

// The mock takes the input so `toHaveBeenCalledWith` is typed against the real prop signature.
function createSaveMock(result = true) {
  return vi.fn(async (_input: SavePaymentMethodInput) => result)
}

const CASH: PaymentMethodView = {
  id: '11111111-1111-4111-8111-111111111111',
  code: 'CASH',
  name: 'Tunai',
  kind: 'CASH',
  requiresReference: false,
  sortOrder: 0,
  isActive: true,
  version: 3,
}

const TRANSFER: PaymentMethodView = {
  id: '22222222-2222-4222-8222-222222222222',
  code: 'TRANSFER',
  name: 'Bank Transfer',
  kind: 'NON_CASH',
  requiresReference: false,
  sortOrder: 1,
  isActive: true,
  version: 7,
}

function openCreateDialog() {
  fireEvent.click(screen.getByRole('button', { name: 'Tambah Metode Bayar' }))
}

function codeInput() {
  return screen.getByLabelText('Kode (A-Z, 0-9, _)') as HTMLInputElement
}

function nameInput() {
  return screen.getByLabelText('Nama tampilan') as HTMLInputElement
}

function sortInput() {
  return screen.getByLabelText('Urutan') as HTMLInputElement
}

function clickSave() {
  fireEvent.click(screen.getByRole('button', { name: 'Simpan Metode' }))
}

function fillValidNewMethod() {
  fireEvent.change(codeInput(), { target: { value: 'qris' } })
  fireEvent.change(nameInput(), { target: { value: 'QRIS' } })
}

describe('PaymentMethodsTable form', () => {
  it('closes the dialog only when the save succeeded', async () => {
    const onSaveMethod = createSaveMock(false)
    render(<PaymentMethodsTable methods={[CASH]} onSaveMethod={onSaveMethod} />)

    openCreateDialog()
    fillValidNewMethod()
    clickSave()

    await waitFor(() => expect(onSaveMethod).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(codeInput().value).toBe('QRIS')

    onSaveMethod.mockResolvedValueOnce(true)
    clickSave()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(onSaveMethod).toHaveBeenCalledTimes(2)
  })

  it('validates code and order on the client before saving', () => {
    const onSaveMethod = createSaveMock()
    render(<PaymentMethodsTable methods={[CASH]} onSaveMethod={onSaveMethod} />)

    openCreateDialog()
    fireEvent.change(codeInput(), { target: { value: 'zz-test' } })
    fireEvent.change(nameInput(), { target: { value: 'Uji' } })
    fireEvent.change(sortInput(), { target: { value: '-3' } })
    clickSave()

    expect(
      screen.getByText('Kode harus 2-20 karakter: huruf A-Z, angka 0-9, atau garis bawah (_).'),
    ).toBeInTheDocument()
    expect(screen.getByText('Urutan harus bilangan bulat 0-9999.')).toBeInTheDocument()
    expect(onSaveMethod).not.toHaveBeenCalled()
  })

  it('rejects a decimal order and a value above the maximum', () => {
    const onSaveMethod = createSaveMock()
    render(<PaymentMethodsTable methods={[CASH]} onSaveMethod={onSaveMethod} />)

    openCreateDialog()
    fillValidNewMethod()
    fireEvent.change(sortInput(), { target: { value: '1.5' } })
    clickSave()
    expect(screen.getByText('Urutan harus bilangan bulat 0-9999.')).toBeInTheDocument()

    fireEvent.change(sortInput(), { target: { value: '10000' } })
    clickSave()
    expect(screen.getByText('Urutan harus bilangan bulat 0-9999.')).toBeInTheDocument()
    expect(onSaveMethod).not.toHaveBeenCalled()
  })

  it('lets the order field be emptied and then reports it as required', () => {
    const onSaveMethod = createSaveMock()
    render(<PaymentMethodsTable methods={[CASH]} onSaveMethod={onSaveMethod} />)

    openCreateDialog()
    fillValidNewMethod()
    fireEvent.change(sortInput(), { target: { value: '' } })
    expect(sortInput().value).toBe('')

    clickSave()
    expect(screen.getByText('Urutan harus bilangan bulat 0-9999.')).toBeInTheDocument()
    expect(onSaveMethod).not.toHaveBeenCalled()
  })

  it('suggests the order after the highest existing one', () => {
    render(
      <PaymentMethodsTable methods={[CASH, TRANSFER]} onSaveMethod={createSaveMock()} />,
    )

    openCreateDialog()
    expect(sortInput().value).toBe('2')
  })

  it('starts the order at 0 and shows the empty title when there are no methods', () => {
    render(<PaymentMethodsTable methods={[]} onSaveMethod={createSaveMock()} />)

    expect(screen.getByText('Belum ada metode pembayaran')).toBeInTheDocument()
    openCreateDialog()
    expect(sortInput().value).toBe('0')
  })

  it('hides a quick template whose code already exists', () => {
    render(
      <PaymentMethodsTable methods={[CASH, TRANSFER]} onSaveMethod={createSaveMock()} />,
    )

    expect(screen.queryByRole('button', { name: '+ Transfer Bank' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ QRIS' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ Kartu Debit/Kredit' })).toBeInTheDocument()
  })

  it('locks the code and sends the loaded version when editing', async () => {
    const onSaveMethod = createSaveMock()
    render(<PaymentMethodsTable methods={[TRANSFER]} onSaveMethod={onSaveMethod} />)

    fireEvent.click(screen.getAllByRole('button', { name: 'Ubah' })[0]!)
    expect(codeInput().disabled).toBe(true)
    expect(screen.getByText('Kode tidak dapat diubah setelah metode dibuat.')).toBeInTheDocument()

    fireEvent.change(nameInput(), { target: { value: 'Transfer Bank' } })
    clickSave()

    await waitFor(() => expect(onSaveMethod).toHaveBeenCalledTimes(1))
    expect(onSaveMethod).toHaveBeenCalledWith(
      expect.objectContaining({
        id: TRANSFER.id,
        expectedVersion: 7,
        code: 'TRANSFER',
        name: 'Transfer Bank',
        sortOrder: 1,
      }),
    )
  })

  it('does not send an id or version when creating', async () => {
    const onSaveMethod = createSaveMock()
    render(<PaymentMethodsTable methods={[CASH]} onSaveMethod={onSaveMethod} />)

    openCreateDialog()
    fillValidNewMethod()
    clickSave()

    await waitFor(() => expect(onSaveMethod).toHaveBeenCalledTimes(1))
    expect(onSaveMethod).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'QRIS', name: 'QRIS', kind: 'NON_CASH', sortOrder: 1 }),
    )
    expect(onSaveMethod).toHaveBeenCalledWith(
      expect.not.objectContaining({ id: expect.anything() }),
    )
    expect(onSaveMethod).toHaveBeenCalledWith(
      expect.not.objectContaining({ expectedVersion: expect.anything() }),
    )
  })

  it('sends one request when the save button is clicked twice quickly', async () => {
    let release: (saved: boolean) => void = () => {}
    const onSaveMethod = vi.fn(
      (_input: SavePaymentMethodInput) =>
        new Promise<boolean>((resolve) => {
          release = resolve
        }),
    )
    render(<PaymentMethodsTable methods={[CASH]} onSaveMethod={onSaveMethod} />)

    openCreateDialog()
    fillValidNewMethod()
    clickSave()
    clickSave()
    expect(onSaveMethod).toHaveBeenCalledTimes(1)

    release(true)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(onSaveMethod).toHaveBeenCalledTimes(1)
  })

  it('focuses the code field when creating and the name field when editing', async () => {
    render(<PaymentMethodsTable methods={[TRANSFER]} onSaveMethod={createSaveMock()} />)

    openCreateDialog()
    await waitFor(() => expect(codeInput()).toHaveFocus())

    fireEvent.click(screen.getByRole('button', { name: 'Batal' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    fireEvent.click(screen.getAllByRole('button', { name: 'Ubah' })[0]!)
    await waitFor(() => expect(nameInput()).toHaveFocus())
  })
})
