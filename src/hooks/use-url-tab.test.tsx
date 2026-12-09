// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TabRule } from '~/lib/admin-nav/tabs'
import { useUrlTab } from './use-url-tab'

type Id = 'info' | 'variants' | 'recipe'

afterEach(() => {
  cleanup()
})

function Probe(props: {
  rules: readonly TabRule<Id>[]
  requested: Id | undefined
  onNavigate: (tab: Id | undefined) => void
  onFallback?: (tab: Id) => void
}) {
  const { activeTab, setActiveTab } = useUrlTab<Id>(props)
  return (
    <div>
      <p data-testid="active">{activeTab ?? 'none'}</p>
      <button type="button" onClick={() => setActiveTab('info')}>
        info
      </button>
      <button type="button" onClick={() => setActiveTab('variants')}>
        variants
      </button>
    </div>
  )
}

const RULES: readonly TabRule<Id>[] = [{ id: 'info' }, { id: 'variants' }, { id: 'recipe' }]

describe('useUrlTab', () => {
  it('uses the default tab when none is requested', () => {
    render(<Probe rules={RULES} requested={undefined} onNavigate={vi.fn()} />)
    expect(screen.getByTestId('active').textContent).toBe('info')
  })

  it('uses the requested tab', () => {
    render(<Probe rules={RULES} requested="variants" onNavigate={vi.fn()} />)
    expect(screen.getByTestId('active').textContent).toBe('variants')
  })

  it('navigates with undefined for the default tab and with the id for others', async () => {
    const user = userEvent.setup()
    const onNavigate = vi.fn()
    render(<Probe rules={RULES} requested="variants" onNavigate={onNavigate} />)
    await user.click(screen.getByRole('button', { name: 'info' }))
    expect(onNavigate).toHaveBeenLastCalledWith(undefined)
    await user.click(screen.getByRole('button', { name: 'variants' }))
    expect(onNavigate).toHaveBeenLastCalledWith('variants')
  })

  it('calls onFallback once when the requested tab does not apply', () => {
    const onFallback = vi.fn()
    const rules: readonly TabRule<Id>[] = [
      { id: 'info' },
      { id: 'variants' },
      { id: 'recipe', applicable: false },
    ]
    const { rerender } = render(
      <Probe rules={rules} requested="recipe" onNavigate={vi.fn()} onFallback={onFallback} />,
    )
    expect(screen.getByTestId('active').textContent).toBe('info')
    expect(onFallback).toHaveBeenCalledTimes(1)
    expect(onFallback).toHaveBeenCalledWith('info')

    rerender(<Probe rules={rules} requested="recipe" onNavigate={vi.fn()} onFallback={onFallback} />)
    expect(onFallback).toHaveBeenCalledTimes(1)
  })

  it('renders nothing active when no tab is available', () => {
    render(<Probe rules={[{ id: 'info', allowed: false }]} requested={undefined} onNavigate={vi.fn()} />)
    expect(screen.getByTestId('active').textContent).toBe('none')
  })
})
