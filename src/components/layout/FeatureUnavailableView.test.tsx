// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'
import { FeatureUnavailableView } from './FeatureUnavailableView'

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

describe('FeatureUnavailableView', () => {
  it('explains that the business type does not use the feature and links to the dashboard', async () => {
    await renderWithRouter(<FeatureUnavailableView />)

    expect(screen.getByRole('heading', { name: 'Fitur tidak tersedia' })).toBeTruthy()
    expect(
      screen.getByText(
        'Tipe usaha tenant ini tidak memakai fitur tersebut. Hubungi operator platform bila tipe usaha perlu diubah.',
      ),
    ).toBeTruthy()
    const link = screen.getByRole('link', { name: 'Kembali ke Beranda' })
    expect(link.getAttribute('href')).toBe('/acme/admin')
  })

  it('has no accessibility violations', async () => {
    const { container } = await renderWithRouter(<FeatureUnavailableView />)
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(result.violations).toEqual([])
  })
})
