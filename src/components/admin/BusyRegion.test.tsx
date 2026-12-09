// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BusyRegion } from './BusyRegion'

afterEach(() => {
  cleanup()
})

describe('BusyRegion', () => {
  it('marks the region busy and keeps the content', () => {
    const { container } = render(
      <BusyRegion busy>
        <p>isi lama</p>
      </BusyRegion>,
    )
    expect(screen.getByText('isi lama')).toBeInTheDocument()
    expect(container.firstElementChild?.getAttribute('aria-busy')).toBe('true')
  })

  it('is not busy by default flow', () => {
    const { container } = render(
      <BusyRegion busy={false}>
        <p>isi</p>
      </BusyRegion>,
    )
    expect(container.firstElementChild?.getAttribute('aria-busy')).toBe('false')
  })
})
