// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useCallback, useState } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale, ensureAdminI18n } from '~/i18n'
import { AuditFilters } from './AuditFilters'
import { EMPTY_AUDIT_FILTERS, type AuditFiltersState } from './audit-filters'

/** Controlled wrapper that behaves like the audit page: stable onChange, state lives outside. */
function Harness({ onChange }: { onChange: (next: AuditFiltersState) => void }) {
  const [value, setValue] = useState<AuditFiltersState>(EMPTY_AUDIT_FILTERS)
  const handleChange = useCallback(
    (next: AuditFiltersState) => {
      setValue(next)
      onChange(next)
    },
    [onChange],
  )
  return (
    <AuditFilters
      value={value}
      options={undefined}
      onChange={handleChange}
      onExport={vi.fn()}
      onVerify={vi.fn()}
    />
  )
}

function searchInput(): HTMLInputElement {
  return screen.getByLabelText('Cari nama entitas') as HTMLInputElement
}

beforeAll(async () => {
  await ensureAdminI18n()
  await changeLocale('id-ID')
})

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('admin/audit AuditFilters search box', () => {
  it('1. debounces typing by 300 ms and reports one change with the final text', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    fireEvent.change(searchInput(), { target: { value: 'e' } })
    fireEvent.change(searchInput(), { target: { value: 'es' } })
    act(() => {
      vi.advanceTimersByTime(299)
    })
    expect(onChange).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith({ ...EMPTY_AUDIT_FILTERS, search: 'es' })
  })

  it('2. reset while typing is still pending clears the box and never revives the search', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    fireEvent.change(searchInput(), { target: { value: 'es' } })
    fireEvent.click(screen.getByRole('button', { name: 'Atur ulang filter' }))
    act(() => {
      vi.advanceTimersByTime(1000)
    })

    expect(searchInput().value).toBe('')
    for (const [next] of onChange.mock.calls) {
      expect((next as AuditFiltersState).search).toBe('')
    }
  })

  it('3. reset after the search was applied clears the box and the filter', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    fireEvent.change(searchInput(), { target: { value: 'es' } })
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(onChange).toHaveBeenLastCalledWith({ ...EMPTY_AUDIT_FILTERS, search: 'es' })

    fireEvent.click(screen.getByRole('button', { name: 'Atur ulang filter' }))
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(searchInput().value).toBe('')
    expect(onChange).toHaveBeenLastCalledWith(EMPTY_AUDIT_FILTERS)
  })

  it('4. changing another filter while typing keeps the typed text', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    fireEvent.change(searchInput(), { target: { value: 'es' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Hanya berisiko' }))
    act(() => {
      vi.advanceTimersByTime(300)
    })

    expect(onChange).toHaveBeenLastCalledWith({
      ...EMPTY_AUDIT_FILTERS,
      riskOnly: true,
      search: 'es',
    })
    expect(searchInput().value).toBe('es')
  })

  it('5. renders the shared Export CSV button and triggers onExport', () => {
    const onExport = vi.fn()
    render(
      <AuditFilters
        value={EMPTY_AUDIT_FILTERS}
        options={undefined}
        onChange={vi.fn()}
        onExport={onExport}
        onVerify={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Ekspor CSV' }))
    expect(onExport).toHaveBeenCalledTimes(1)
  })
})
