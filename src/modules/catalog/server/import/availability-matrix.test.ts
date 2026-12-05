import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  effectiveStatus,
  planAvailabilityCell,
  type CellContext,
} from './availability-matrix'

describe('availability-matrix (BR-CAT-040)', () => {
  it('returns unchanged when no rows exist and wanted is AVAILABLE', () => {
    const ctx: CellContext = {
      productActive: true,
      skuActive: true,
      hasVariants: false,
      productRow: null,
      skuOverride: null,
    }
    expect(effectiveStatus(ctx)).toBe('AVAILABLE')
    expect(planAvailabilityCell(ctx, 'AVAILABLE')).toEqual({ type: 'unchanged' })
  })

  it('upserts product row for non-variant product when changing AVAILABLE -> UNAVAILABLE', () => {
    const ctx: CellContext = {
      productActive: true,
      skuActive: true,
      hasVariants: false,
      productRow: { id: 'pr-1', status: 'AVAILABLE' },
      skuOverride: null,
    }
    expect(planAvailabilityCell(ctx, 'UNAVAILABLE')).toEqual({
      type: 'upsertProductRow',
      status: 'UNAVAILABLE',
      tombstoneOverrideId: null,
    })
  })

  it('upserts SKU override for variant product when wanted differs from active parent', () => {
    const ctx: CellContext = {
      productActive: true,
      skuActive: true,
      hasVariants: true,
      productRow: { id: 'pr-1', status: 'AVAILABLE' },
      skuOverride: null,
    }
    expect(planAvailabilityCell(ctx, 'UNAVAILABLE')).toEqual({
      type: 'upsertOverride',
      status: 'UNAVAILABLE',
    })
  })

  it('tombstones override when variant wanted matches active parent AVAILABLE', () => {
    const ctx: CellContext = {
      productActive: true,
      skuActive: true,
      hasVariants: true,
      productRow: { id: 'pr-1', status: 'AVAILABLE' },
      skuOverride: { id: 'ov-1', status: 'UNAVAILABLE' },
    }
    expect(planAvailabilityCell(ctx, 'AVAILABLE')).toEqual({
      type: 'tombstoneOverride',
      id: 'ov-1',
    })
  })

  it('tombstones override when variant parent is UNAVAILABLE and override was AVAILABLE', () => {
    const ctx: CellContext = {
      productActive: true,
      skuActive: true,
      hasVariants: true,
      productRow: { id: 'pr-1', status: 'UNAVAILABLE' },
      skuOverride: { id: 'ov-2', status: 'AVAILABLE' },
    }
    expect(effectiveStatus(ctx)).toBe('AVAILABLE')
    expect(planAvailabilityCell(ctx, 'UNAVAILABLE')).toEqual({
      type: 'tombstoneOverride',
      id: 'ov-2',
    })
  })

  it('rejects AVAILABLE for inactive product or SKU, allows UNAVAILABLE as unchanged', () => {
    const ctx: CellContext = {
      productActive: true,
      skuActive: false,
      hasVariants: false,
      productRow: { id: 'pr-1', status: 'AVAILABLE' },
      skuOverride: null,
    }
    expect(effectiveStatus(ctx)).toBe('UNAVAILABLE')
    expect(planAvailabilityCell(ctx, 'AVAILABLE')).toEqual({ type: 'error', code: 'ITEM_INACTIVE' })
    expect(planAvailabilityCell(ctx, 'UNAVAILABLE')).toEqual({ type: 'unchanged' })
  })

  it('handles PRD BR-CAT-040 Kaos-S & Kaos-M example accurately', () => {
    const kaosS: CellContext = {
      productActive: true,
      skuActive: true,
      hasVariants: true,
      productRow: { id: 'pr-kaos', status: 'AVAILABLE' },
      skuOverride: null,
    }
    const kaosM: CellContext = {
      productActive: true,
      skuActive: true,
      hasVariants: true,
      productRow: { id: 'pr-kaos', status: 'AVAILABLE' },
      skuOverride: { id: 'ov-kaos-m', status: 'UNAVAILABLE' },
    }
    expect(planAvailabilityCell(kaosS, 'UNAVAILABLE')).toEqual({
      type: 'upsertOverride',
      status: 'UNAVAILABLE',
    })
    expect(planAvailabilityCell(kaosM, 'AVAILABLE')).toEqual({
      type: 'tombstoneOverride',
      id: 'ov-kaos-m',
    })
  })

  it('property: applying planned action on active item yields effectiveStatus === wanted', () => {
    const statusArb = fc.constantFrom<'AVAILABLE' | 'UNAVAILABLE'>('AVAILABLE', 'UNAVAILABLE')
    const rowArb = (id: string) =>
      fc.option(fc.record({ id: fc.constant(id), status: statusArb }), { nil: null })

    fc.assert(
      fc.property(
        fc.boolean(),
        rowArb('pr-1'),
        rowArb('ov-1'),
        statusArb,
        (hasVariants, productRow, skuOverride, wanted) => {
          const ctx: CellContext = {
            productActive: true,
            skuActive: true,
            hasVariants,
            productRow,
            skuOverride,
          }
          const action = planAvailabilityCell(ctx, wanted)
          let next: CellContext = ctx
          if (action.type === 'upsertProductRow') {
            next = {
              ...ctx,
              productRow: { id: ctx.productRow?.id ?? 'pr-new', status: action.status },
              skuOverride: action.tombstoneOverrideId ? null : ctx.skuOverride,
            }
          } else if (action.type === 'upsertOverride') {
            next = {
              ...ctx,
              skuOverride: { id: ctx.skuOverride?.id ?? 'ov-new', status: action.status },
            }
          } else if (action.type === 'tombstoneOverride') {
            next = { ...ctx, skuOverride: null }
          }
          expect(effectiveStatus(next)).toBe(wanted)
        },
      ),
    )
  })
})
