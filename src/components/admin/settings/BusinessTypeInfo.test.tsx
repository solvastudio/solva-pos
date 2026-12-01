// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changeLocale } from '~/i18n'
import { BusinessTypeInfo } from './BusinessTypeInfo'

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

describe('BusinessTypeInfo', () => {
  it('shows the label of each business type', () => {
    for (const [type, label] of [
      ['FNB', 'F&B'],
      ['RETAIL', 'Retail'],
      ['BOTH', 'F&B + Retail'],
    ] as const) {
      const { unmount } = render(<BusinessTypeInfo businessType={type} />)
      expect(screen.getByText(label)).toBeTruthy()
      unmount()
    }
  })

  it('explains that only the platform operator can change it and has no accessibility violations', async () => {
    const { container } = render(<BusinessTypeInfo businessType="BOTH" />)
    expect(screen.getByText(/operator platform/i)).toBeTruthy()
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(result.violations).toEqual([])
  })
})
