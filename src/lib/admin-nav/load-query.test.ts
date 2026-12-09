import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { loadQuery } from './load-query'

describe('loadQuery', () => {
  it('waits for the data on enter', async () => {
    const client = new QueryClient()
    const queryFn = vi.fn().mockResolvedValue('data')
    await loadQuery(client, { queryKey: ['k'], queryFn }, 'enter')
    expect(client.getQueryData(['k'])).toBe('data')
  })

  it('waits for the data on preload', async () => {
    const client = new QueryClient()
    await loadQuery(client, { queryKey: ['k'], queryFn: async () => 'data' }, 'preload')
    expect(client.getQueryData(['k'])).toBe('data')
  })

  it('returns at once on stay while the fetch continues in the background', async () => {
    const client = new QueryClient()
    const queryFn = vi.fn(() => new Promise<string>(() => {}))
    await loadQuery(client, { queryKey: ['k'], queryFn }, 'stay')
    expect(queryFn).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(['k'])).toBeUndefined()
  })
})
