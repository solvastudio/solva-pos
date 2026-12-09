import { describe, expect, it } from 'vitest'
import { i18next } from '~/i18n'

describe('lowerFirst interpolation format', () => {
  it('lowercases a field label inside a sentence but keeps acronyms', () => {
    const t = i18next.getFixedT('id-ID')
    expect(t('validation.selectRequired', { field: 'Outlet' })).toBe('Pilih outlet terlebih dahulu.')
    expect(t('validation.selectRequired', { field: 'UOM' })).toBe('Pilih UOM terlebih dahulu.')
    expect(t('validation.selectRequired', { field: 'GR rujukan' })).toBe('Pilih GR rujukan terlebih dahulu.')
  })
})
