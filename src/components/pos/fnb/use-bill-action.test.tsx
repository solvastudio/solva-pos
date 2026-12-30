// @vitest-environment jsdom
import { act, cleanup, renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ToastProvider } from '~/components/ui/Toast'
import { changeLocale } from '~/i18n'
import { BillRepoError } from '~/pos/data/bill-errors'
import { useBillAction } from './use-bill-action'

beforeEach(async () => {
  await changeLocale('id-ID')
})
afterEach(cleanup)

const wrapper = ({ children }: { children: ReactNode }) => <ToastProvider>{children}</ToastProvider>

describe('useBillAction', () => {
  it('shows a translated message when a write fails, never the developer text', async () => {
    const { result } = renderHook(() => useBillAction(), { wrapper })

    await act(() => result.current(() => Promise.reject(new BillRepoError('BILL_NOT_FOUND', 'Bill is not open'))))
    expect(screen.getByText('Bill ini sudah ditutup atau dipindahkan. Kembali ke daftar meja.')).toBeTruthy()

    await act(() => result.current(() => Promise.reject(new Error('boom'))))
    expect(screen.getByText('Aksi gagal disimpan. Coba lagi.')).toBeTruthy()
    expect(screen.queryByText(/boom|Bill is not open/)).toBeNull()
  })
})
