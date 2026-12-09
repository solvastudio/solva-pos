// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useReportDirty } from './use-report-dirty'

afterEach(() => {
  cleanup()
})

function Probe(props: { dirty: boolean; onDirtyChange: (dirty: boolean) => void }) {
  useReportDirty(props.dirty, props.onDirtyChange)
  return null
}

describe('useReportDirty', () => {
  it('reports the current value and every change', () => {
    const onDirtyChange = vi.fn()
    const { rerender } = render(<Probe dirty={false} onDirtyChange={onDirtyChange} />)
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    rerender(<Probe dirty onDirtyChange={onDirtyChange} />)
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  })

  it('reports false when the component unmounts', () => {
    const onDirtyChange = vi.fn()
    const { unmount } = render(<Probe dirty onDirtyChange={onDirtyChange} />)
    unmount()
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  })

  it('does nothing without a callback', () => {
    expect(() => render(<Probe dirty onDirtyChange={undefined as never} />)).not.toThrow()
  })
})
