// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StockDocSectionId } from '~/lib/admin-nav/stock-docs'
import { StockDocsNavContext, useSectionOutletFilter, useStockOutletFilter } from './stock-docs-context'

afterEach(() => {
  cleanup()
})

describe('useSectionOutletFilter', () => {
  it('keeps the outlet inside one menu and clears it in another', () => {
    const { result, rerender } = renderHook(
      ({ section }: { section: StockDocSectionId | null }) => useSectionOutletFilter(section),
      { initialProps: { section: 'purchasing' as StockDocSectionId | null } },
    )
    act(() => result.current[1]('outlet-1'))
    expect(result.current[0]).toBe('outlet-1')

    rerender({ section: 'purchasing' })
    expect(result.current[0]).toBe('outlet-1')

    rerender({ section: 'control' })
    expect(result.current[0]).toBe('')
  })
})

describe('useStockOutletFilter', () => {
  it('uses local state outside the layout', () => {
    const { result } = renderHook(() => useStockOutletFilter())
    act(() => result.current[1]('outlet-2'))
    expect(result.current[0]).toBe('outlet-2')
  })

  it('uses the value of the layout when there is one', () => {
    const setOutletId = vi.fn()
    const wrapper = ({ children }: { children: ReactNode }) => (
      <StockDocsNavContext.Provider value={{ showStocktakeBlock: vi.fn(), outletId: 'outlet-3', setOutletId }}>
        {children}
      </StockDocsNavContext.Provider>
    )
    const { result } = renderHook(() => useStockOutletFilter(), { wrapper })
    expect(result.current[0]).toBe('outlet-3')
    act(() => result.current[1]('outlet-4'))
    expect(setOutletId).toHaveBeenCalledWith('outlet-4')
  })
})
