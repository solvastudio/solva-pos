import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import v1FinalizeSaleFixture from '../../../../tests/fixtures/contracts/v1/FinalizeSale.json'
import { COMMAND_PAYLOAD_SCHEMAS } from '../commands'
import { migrateCommandPayload } from './index'

describe('contracts/migrators framework', () => {
  const OpenShiftV1 = z
    .object({
      shift: z.object({
        id: z.string(),
        opening_cash: z.number().int().min(0),
      }),
    })
    .strict()

  const OpenShiftV2 = z
    .object({
      shift: z.object({
        id: z.string(),
        opening_cash: z.number().int().min(0),
        float_verified: z.boolean(),
      }),
    })
    .strict()

  const OpenShiftV3 = z
    .object({
      shift: z.object({
        id: z.string(),
        opening_cash: z.number().int().min(0),
        float_verified: z.boolean(),
        currency: z.literal('IDR'),
      }),
    })
    .strict()

  const syntheticSchemas = {
    OpenShift: { 1: OpenShiftV1, 2: OpenShiftV2, 3: OpenShiftV3 },
  }

  const syntheticMigrators = {
    OpenShift: {
      1: (raw: unknown) => {
        const p = OpenShiftV1.parse(raw)
        return { shift: { ...p.shift, float_verified: p.shift.opening_cash >= 0 } }
      },
      2: (raw: unknown) => {
        const p = OpenShiftV2.parse(raw)
        return { shift: { ...p.shift, currency: 'IDR' as const } }
      },
    },
  }

  it('chains forward migrators across synthetic v1 -> v2 -> v3 and validates golden pairs', () => {
    const goldenV1 = { shift: { id: 'shift-1', opening_cash: 300000 } }
    const expectedV3 = { shift: { id: 'shift-1', opening_cash: 300000, float_verified: true, currency: 'IDR' } }

    const migrated = migrateCommandPayload('OpenShift', 1, 3, goldenV1, {
      migrators: syntheticMigrators,
      schemas: syntheticSchemas,
    })
    expect(migrated).toEqual(expectedV3)

    expect(() =>
      migrateCommandPayload('OpenShift', 3, 2, migrated, {
        migrators: syntheticMigrators,
        schemas: syntheticSchemas,
      }),
    ).toThrow()
  })

  it('preserves validity across random valid v1 payloads migrated forward to synthetic v2', () => {
    fc.assert(
      fc.property(
        fc.uuid(),
        fc.integer({ min: 0, max: 50_000_000 }),
        (id, openingCash) => {
          const v1Payload = { shift: { id, opening_cash: openingCash } }
          const v2Payload = migrateCommandPayload('OpenShift', 1, 2, v1Payload, {
            migrators: syntheticMigrators,
            schemas: syntheticSchemas,
          })
          expect(OpenShiftV2.safeParse(v2Payload).success).toBe(true)
        },
      ),
      { numRuns: 200 },
    )
  })

  it('migrates real v1 FinalizeSale and AppendBillEvents payloads to v2', () => {
    const migratedSale = migrateCommandPayload('FinalizeSale', 1, 2, v1FinalizeSaleFixture, {
      schemas: COMMAND_PAYLOAD_SCHEMAS,
    }) as { lines: Array<{ product_type: unknown; track_stock: unknown }> }
    expect(migratedSale.lines.every((l) => l.product_type === null && l.track_stock === null)).toBe(true)

    const v1BillBatch = {
      bill_id: '01950000-0000-7000-8000-000000000101',
      events: [
        {
          id: '01950000-0000-7000-8000-000000001001',
          bill_id: '01950000-0000-7000-8000-000000000101',
          bill_seq: 1,
          device_id: '01950000-0000-7000-8000-000000000201',
          register_id: '01950000-0000-7000-8000-000000000301',
          device_seq: 10,
          staff_id: '01950000-0000-7000-8000-000000000401',
          event_type: 'ITEM_ADDED',
          payload: {
            item_id: '01950000-0000-7000-8000-000000000601',
            line_no: 1,
            sku_id: '01950000-0000-7000-8000-000000000701',
            uom_id: '01950000-0000-7000-8000-000000000801',
            sku_code: 'NASGOR-01',
            item_name: 'Nasi Goreng',
            uom_code: 'pcs',
            qty: '1',
            conversion_factor: '1',
            unit_price: 40000,
            price_source: 'TENANT_DEFAULT',
            is_open_price: false,
            taxable: true,
            modifiers: [],
          },
          created_at_device: '2026-11-24T12:41:00.000Z',
          clock_offset_ms: 0,
          occurred_at: '2026-11-24T12:41:00.000Z',
          business_date: '2026-11-24',
          schema_version: 1,
        },
      ],
    }
    const migratedBill = migrateCommandPayload('AppendBillEvents', 1, 2, v1BillBatch, {
      schemas: COMMAND_PAYLOAD_SCHEMAS,
    }) as { events: Array<{ payload: { product_type: unknown; track_stock: unknown } }> }
    expect(migratedBill.events[0]!.payload.product_type).toBeNull()
    expect(migratedBill.events[0]!.payload.track_stock).toBeNull()
  })
})
