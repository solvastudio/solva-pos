import { isNotFound } from '@tanstack/react-router'
import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { isDocNotFound, loadStockDoc } from './stock-doc-route'

describe('isDocNotFound', () => {
  it('is true only for a VALIDATION_FAILED public error', () => {
    expect(isDocNotFound(new Error('VALIDATION_FAILED#abc123'))).toBe(true)
    expect(isDocNotFound(new Error('FORBIDDEN#abc123'))).toBe(false)
    expect(isDocNotFound(new Error('boom'))).toBe(false)
    expect(isDocNotFound('VALIDATION_FAILED#abc123')).toBe(false)
  })
})

describe('loadStockDoc', () => {
  it('returns the data', async () => {
    const client = new QueryClient()
    const data = await loadStockDoc(client, { queryKey: ['d'], queryFn: async () => ({ id: 'x' }) })
    expect(data).toEqual({ id: 'x' })
  })

  it('turns a not-found error into the router not-found', async () => {
    const client = new QueryClient()
    const failing = loadStockDoc(client, {
      queryKey: ['d2'],
      queryFn: async () => {
        throw new Error('VALIDATION_FAILED#abc123')
      },
      retry: false,
    })
    await expect(failing).rejects.toSatisfy((e: unknown) => isNotFound(e))
  })

  it('rethrows any other error', async () => {
    const client = new QueryClient()
    const failing = loadStockDoc(client, {
      queryKey: ['d3'],
      queryFn: async () => {
        throw new Error('FORBIDDEN#abc123')
      },
      retry: false,
    })
    await expect(failing).rejects.toThrow('FORBIDDEN#abc123')
  })

  it('refetches even when fresh-looking data is cached', async () => {
    const client = new QueryClient()
    client.setQueryData(['d4'], { status: 'DRAFT' })
    const data = await loadStockDoc(client, {
      queryKey: ['d4'],
      queryFn: async () => ({ status: 'POSTED' }),
    })
    expect(data).toEqual({ status: 'POSTED' })
  })
})
