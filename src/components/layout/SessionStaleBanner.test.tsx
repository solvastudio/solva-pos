// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changeLocale } from '~/i18n'
import { SessionStaleBanner } from './SessionStaleBanner'

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

describe('SessionStaleBanner', () => {
  it('announces the connection problem as a status message', () => {
    render(<SessionStaleBanner />)
    expect(screen.getByRole('status').textContent).toContain('Koneksi bermasalah')
  })

  it('has no accessibility violations', async () => {
    const { container } = render(<SessionStaleBanner />)
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(result.violations).toEqual([])
  })
})
