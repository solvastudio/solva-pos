import { describe, expect, it } from 'vitest'
import type { LabelRowView } from '~/modules/catalog/shared'
import { labelsNeededAfterFill } from './label-fill'

const row = (skuUomId: string) => ({ skuUomId }) as LabelRowView

describe('labelsNeededAfterFill (BR-CAT-063)', () => {
  it('overwrites matched rows and keeps the others', () => {
    const matched = { total: 2, rows: [row('a'), row('b')] }
    expect(labelsNeededAfterFill({ a: 50, z: 7 }, matched, 3)).toBe(13)
  })

  it('uses the match size when the server returns no rows', () => {
    expect(labelsNeededAfterFill({ z: 7 }, { total: 5000, rows: [] }, 2)).toBe(10000)
  })
})
