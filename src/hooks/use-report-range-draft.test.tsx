// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useReportRangeDraft } from './use-report-range-draft'

describe('useReportRangeDraft', () => {
  it('starts from the applied range', () => {
    const { result } = renderHook(() =>
      useReportRangeDraft({ from: '2026-11-01', to: '2026-11-07', onApply: vi.fn() }),
    )
    expect(result.current.fromDraft).toBe('2026-11-01')
    expect(result.current.toDraft).toBe('2026-11-07')
  })

  it('applies a valid range on submit', () => {
    const onApply = vi.fn()
    const { result } = renderHook(() =>
      useReportRangeDraft({ from: undefined, to: undefined, onApply }),
    )
    act(() => {
      result.current.setFromDraft('2026-11-01')
      result.current.setToDraft('2026-11-07')
    })
    let ok = false
    act(() => {
      ok = result.current.submit()
    })
    expect(ok).toBe(true)
    expect(onApply).toHaveBeenCalledWith({ from: '2026-11-01', to: '2026-11-07' })
  })

  it('applies "both empty" as the server default', () => {
    const onApply = vi.fn()
    const { result } = renderHook(() =>
      useReportRangeDraft({ from: '2026-11-01', to: '2026-11-07', onApply }),
    )
    act(() => {
      result.current.setFromDraft('')
      result.current.setToDraft('')
    })
    act(() => {
      result.current.submit()
    })
    expect(onApply).toHaveBeenCalledWith({ from: undefined, to: undefined })
  })

  it('reports a per-field error and does not apply when only one date is filled', () => {
    const onApply = vi.fn()
    const { result } = renderHook(() =>
      useReportRangeDraft({ from: undefined, to: undefined, onApply }),
    )
    act(() => {
      result.current.setFromDraft('2026-11-01')
    })
    let ok = true
    act(() => {
      ok = result.current.submit()
    })
    expect(ok).toBe(false)
    expect(onApply).not.toHaveBeenCalled()
    expect(result.current.errors).toEqual({ to: 'admin.report.rangeBothRequired' })
  })

  it('clears the error when a box is edited', () => {
    const { result } = renderHook(() =>
      useReportRangeDraft({ from: undefined, to: undefined, onApply: vi.fn() }),
    )
    act(() => {
      result.current.setFromDraft('2026-11-01')
    })
    act(() => {
      result.current.submit()
    })
    expect(result.current.errors.to).toBeDefined()
    act(() => {
      result.current.setToDraft('2026-11-02')
    })
    expect(result.current.errors).toEqual({})
  })

  it('follows the applied range when it changes from outside', () => {
    const { result, rerender } = renderHook(
      (props: { from?: string; to?: string }) =>
        useReportRangeDraft({ from: props.from, to: props.to, onApply: vi.fn() }),
      { initialProps: { from: '2026-11-01', to: '2026-11-07' } as { from?: string; to?: string } },
    )
    rerender({ from: undefined, to: undefined })
    expect(result.current.fromDraft).toBe('')
    expect(result.current.toDraft).toBe('')
  })

  it('reset clears the boxes and applies the default', () => {
    const onApply = vi.fn()
    const { result } = renderHook(() =>
      useReportRangeDraft({ from: '2026-11-01', to: '2026-11-07', onApply }),
    )
    act(() => {
      result.current.reset()
    })
    expect(result.current.fromDraft).toBe('')
    expect(onApply).toHaveBeenCalledWith({ from: undefined, to: undefined })
  })
})
