// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COMPACT_QUERY, PHONE_QUERY, usePhoneLayout } from './use-layout'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('use-layout', () => {
  it('uses the same queries as the CSS variants', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/app.css'), 'utf8')
    expect(css).toContain(`@media ${COMPACT_QUERY} {`)
    expect(css).toContain(`@media ${PHONE_QUERY} {`)
  })

  it('is wide when matchMedia is missing', () => {
    const { result } = renderHook(() => usePhoneLayout())
    expect(result.current).toBe(false)
  })

  it('follows matchMedia', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === PHONE_QUERY,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }))
    const { result } = renderHook(() => usePhoneLayout())
    expect(result.current).toBe(true)
  })
})
