import { describe, expect, it } from 'vitest'
import cnFixture from '../../../tests/fixtures/contracts/v1/FinalizeCreditNote.json'
import openShiftFixture from '../../../tests/fixtures/contracts/v1/OpenShift.json'
import finalizeSaleV2Fixture from '../../../tests/fixtures/contracts/v2/FinalizeSale.json'
import { FinalizeCreditNotePayloadV1 } from './commands/finalize-credit-note'
import { FinalizeSalePayloadV2 } from './commands/finalize-sale'
import { BillOpenedPayloadSchema } from './commands/fnb'
import { OpenShiftPayloadV1 } from './commands/shift'

const billOpenedBase = {
  table_id: '01950000-0000-7000-8000-000000000501',
  bill_ref: 'B-001',
}

describe('contracts optional outlet_timezone field', () => {
  it.each([
    {
      name: 'FinalizeSale v2',
      parse: (tz?: string) => {
        const clone = structuredClone(finalizeSaleV2Fixture) as { sale: Record<string, unknown> }
        if (tz !== undefined) clone.sale.outlet_timezone = tz
        return FinalizeSalePayloadV2.parse(clone).sale.outlet_timezone
      },
    },
    {
      name: 'FinalizeCreditNote v1',
      parse: (tz?: string) => {
        const clone = structuredClone(cnFixture) as { credit_note: Record<string, unknown> }
        if (tz !== undefined) clone.credit_note.outlet_timezone = tz
        return FinalizeCreditNotePayloadV1.parse(clone).credit_note.outlet_timezone
      },
    },
    {
      name: 'OpenShift v1',
      parse: (tz?: string) => {
        const clone = structuredClone(openShiftFixture) as { shift: Record<string, unknown> }
        if (tz !== undefined) clone.shift.outlet_timezone = tz
        return OpenShiftPayloadV1.parse(clone).shift.outlet_timezone
      },
    },
    {
      name: 'BillOpenedPayload',
      parse: (tz?: string) => {
        const clone: Record<string, unknown> = { ...billOpenedBase }
        if (tz !== undefined) clone.outlet_timezone = tz
        return BillOpenedPayloadSchema.parse(clone).outlet_timezone
      },
    },
  ])('$name accepts omitted or valid outlet_timezone and rejects UTC', ({ parse }) => {
    expect(parse(undefined)).toBeUndefined()
    expect(parse('Asia/Makassar')).toBe('Asia/Makassar')
    expect(() => parse('UTC')).toThrow()
  })
})
