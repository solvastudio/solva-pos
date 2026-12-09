// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useCallback, useState } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { changeLocale, ensureAdminI18n } from '~/i18n'
import { AuditFilters } from './AuditFilters'
import { EMPTY_AUDIT_FILTERS, type AuditFiltersState } from './audit-filters'

/** Controlled wrapper that behaves like the audit page: state lives outside the component. */
function Harness({
  onChange,
  initial = EMPTY_AUDIT_FILTERS,
}: {
  onChange: (next: AuditFiltersState) => void
  initial?: AuditFiltersState
}) {
  const [value, setValue] = useState<AuditFiltersState>(initial)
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

afterEach(() => {
  cleanup()
})

describe('admin/audit AuditFilters', () => {
  it('1. typing in the search box changes nothing until Apply or Enter', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    fireEvent.change(searchInput(), { target: { value: 'es' } })
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Terapkan' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith({ ...EMPTY_AUDIT_FILTERS, search: 'es' })
  })

  it('2. pressing Enter in the search box applies it', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    fireEvent.change(searchInput(), { target: { value: 'es' } })
    fireEvent.submit(searchInput().closest('form')!)
    expect(onChange).toHaveBeenLastCalledWith({ ...EMPTY_AUDIT_FILTERS, search: 'es' })
  })

  it('3. reset clears the box and the filters', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} initial={{ ...EMPTY_AUDIT_FILTERS, search: 'es', riskOnly: true }} />)
    expect(searchInput().value).toBe('es')

    fireEvent.click(screen.getByRole('button', { name: 'Atur ulang filter' }))
    expect(searchInput().value).toBe('')
    expect(onChange).toHaveBeenLastCalledWith(EMPTY_AUDIT_FILTERS)
  })

  it('4. a checkbox applies at once together with the typed text', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    fireEvent.change(searchInput(), { target: { value: 'es' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Hanya berisiko' }))

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenLastCalledWith({ ...EMPTY_AUDIT_FILTERS, riskOnly: true, search: 'es' })
    expect(searchInput().value).toBe('es')
  })

  it('5. renders the shared Export CSV button and triggers onExport without applying filters', () => {
    const onExport = vi.fn()
    const onChange = vi.fn()
    render(
      <AuditFilters
        value={EMPTY_AUDIT_FILTERS}
        options={undefined}
        onChange={onChange}
        onExport={onExport}
        onVerify={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Ekspor CSV' }))
    expect(onExport).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('6. the draft follows the applied filters when they change from outside', () => {
    const { rerender } = render(
      <AuditFilters
        value={EMPTY_AUDIT_FILTERS}
        options={undefined}
        onChange={vi.fn()}
        onExport={vi.fn()}
        onVerify={vi.fn()}
      />,
    )
    rerender(
      <AuditFilters
        value={{ ...EMPTY_AUDIT_FILTERS, search: 'kopi' }}
        options={undefined}
        onChange={vi.fn()}
        onExport={vi.fn()}
        onVerify={vi.fn()}
      />,
    )
    expect(searchInput().value).toBe('kopi')
  })
})
