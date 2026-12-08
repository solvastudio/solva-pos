import { describe, expect, it } from 'vitest'
import { adjDraftSchema } from '~/lib/contracts/inventory'
import { directionForReason, STOCK_ADJUSTMENT_REASONS } from './movement-types'

describe('inventory/domain/movement-types', () => {
  it('derives line direction per stock adjustment reason', () => {
    expect(directionForReason('RUSAK')).toBe('OUT')
    expect(directionForReason('DITEMUKAN')).toBe('IN')
    expect(directionForReason('LAINNYA')).toBeNull()
  })

  it('keeps adjDraftSchema reason options synced with STOCK_ADJUSTMENT_REASONS', () => {
    expect(adjDraftSchema.shape.reason.options).toEqual([...STOCK_ADJUSTMENT_REASONS])
  })
})
