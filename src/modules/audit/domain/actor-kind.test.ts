import { describe, expect, it } from 'vitest'
import { actorKindOf, maskOperatorId } from './actor-kind'

describe('audit/domain actor-kind', () => {
  it('resolves USER, PLATFORM, and SYSTEM actor kinds', () => {
    expect(
      actorKindOf({
        actorUserId: '019a0000-0000-7000-8000-000000000001',
        channel: 'ADMIN',
        beforeData: null,
        afterData: null,
      }),
    ).toBe('USER')

    expect(
      actorKindOf({
        actorUserId: null,
        channel: 'PLATFORM',
        beforeData: null,
        afterData: null,
      }),
    ).toBe('PLATFORM')

    expect(
      actorKindOf({
        actorUserId: null,
        channel: 'ADMIN',
        beforeData: null,
        afterData: { operatorId: 'x' },
      }),
    ).toBe('PLATFORM')

    expect(
      actorKindOf({
        actorUserId: null,
        channel: null,
        beforeData: null,
        afterData: null,
      }),
    ).toBe('SYSTEM')
  })

  it('masks top-level operatorId while preserving other fields and null', () => {
    expect(maskOperatorId({ operatorId: 'x', name: 'a' })).toEqual({ name: 'a' })
    expect(maskOperatorId(null)).toBeNull()
  })
})
