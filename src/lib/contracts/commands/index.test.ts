import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import appendAuditFixture from '../../../../tests/fixtures/contracts/v1/AppendAudit.json'
import closeShiftFixture from '../../../../tests/fixtures/contracts/v1/CloseShift.json'
import finalizeCreditNoteFixture from '../../../../tests/fixtures/contracts/v1/FinalizeCreditNote.json'
import finalizeSaleFixture from '../../../../tests/fixtures/contracts/v1/FinalizeSale.json'
import openShiftFixture from '../../../../tests/fixtures/contracts/v1/OpenShift.json'
import recordCashMovementFixture from '../../../../tests/fixtures/contracts/v1/RecordCashMovement.json'
import voidSaleFixture from '../../../../tests/fixtures/contracts/v1/VoidSale.json'
import appendAuditV2Fixture from '../../../../tests/fixtures/contracts/v2/AppendAudit.json'
import appendBillEventsV2Fixture from '../../../../tests/fixtures/contracts/v2/AppendBillEvents.json'
import closeShiftV2Fixture from '../../../../tests/fixtures/contracts/v2/CloseShift.json'
import finalizeCreditNoteV2Fixture from '../../../../tests/fixtures/contracts/v2/FinalizeCreditNote.json'
import finalizeSaleV2Fixture from '../../../../tests/fixtures/contracts/v2/FinalizeSale.json'
import finalizeSaleV211Fixture from '../../../../tests/fixtures/contracts/v2/FinalizeSale.v11.json'
import openShiftV2Fixture from '../../../../tests/fixtures/contracts/v2/OpenShift.json'
import recordCashMovementV2Fixture from '../../../../tests/fixtures/contracts/v2/RecordCashMovement.json'
import voidSaleV2Fixture from '../../../../tests/fixtures/contracts/v2/VoidSale.json'
import { COMMAND_TYPE } from '../enums'
import { MIGRATORS } from '../migrators'
import { UPCASTERS } from '../upcasters'
import {
  COMMAND_PAYLOAD_SCHEMAS,
  ContractError,
  getLatestSchemaVersion,
  parseCommandPayload,
  type FinalizeSalePayloadV2,
} from './index'

const FIXTURES = {
  FinalizeSale: finalizeSaleFixture,
  VoidSale: voidSaleFixture,
  FinalizeCreditNote: finalizeCreditNoteFixture,
  OpenShift: openShiftFixture,
  RecordCashMovement: recordCashMovementFixture,
  CloseShift: closeShiftFixture,
  AppendAudit: appendAuditFixture,
} as const

describe('contracts/commands registry & parseCommandPayload', () => {
  it('registers all F3 v1 schemas plus AppendAudit and validates their golden fixtures', () => {
    for (const [type, fixture] of Object.entries(FIXTURES) as Array<
      [keyof typeof FIXTURES, unknown]
    >) {
      expect(getLatestSchemaVersion(type)).toBe(2)
      expect(COMMAND_PAYLOAD_SCHEMAS[type][1]).toBeDefined()
      const parsed = parseCommandPayload(type, 1, fixture)
      expect(parsed).toBeDefined()
    }
  })

  it('registers v2 schemas, v1->v2 upcasters, and v1->v2 migrators for every CommandType and parses v2 fixtures', () => {
    for (const type of COMMAND_TYPE) {
      expect(COMMAND_PAYLOAD_SCHEMAS[type][2], `${type} missing v2 schema`).toBeDefined()
      expect(UPCASTERS[type]?.[1], `${type} missing v1 upcaster`).toBeDefined()
      expect(MIGRATORS[type]?.[1], `${type} missing v1 migrator`).toBeDefined()
    }

    const v2Fixtures = [
      ['FinalizeSale', finalizeSaleV2Fixture],
      ['FinalizeSale', finalizeSaleV211Fixture],
      ['VoidSale', voidSaleV2Fixture],
      ['FinalizeCreditNote', finalizeCreditNoteV2Fixture],
      ['OpenShift', openShiftV2Fixture],
      ['RecordCashMovement', recordCashMovementV2Fixture],
      ['CloseShift', closeShiftV2Fixture],
      ['AppendAudit', appendAuditV2Fixture],
      ['AppendBillEvents', appendBillEventsV2Fixture],
    ] as const
    for (const [type, fixture] of v2Fixtures) {
      expect(parseCommandPayload(type, 2, fixture)).toBeDefined()
    }

    const upcastedV1 = parseCommandPayload(
      'FinalizeSale',
      1,
      finalizeSaleFixture,
    ) as FinalizeSalePayloadV2
    for (const line of upcastedV1.lines) {
      expect(line.product_type).toBeNull()
      expect(line.track_stock).toBeNull()
    }
  })

  it('throws UPDATE_REQUIRED when version is below minimum supported and VALIDATION_FAILED otherwise', () => {
    const syntheticV2Only = {
      OpenShift: {
        2: z.object({ shift: z.object({ opening_cash: z.number() }) }),
      },
    }

    try {
      parseCommandPayload('OpenShift', 1, {}, { schemas: syntheticV2Only })
      expect.unreachable('should throw ContractError')
    } catch (err) {
      expect(err).toBeInstanceOf(ContractError)
      expect((err as ContractError).code).toBe('UPDATE_REQUIRED')
    }

    try {
      parseCommandPayload('OpenShift', 99, {}, { schemas: syntheticV2Only })
      expect.unreachable('should throw ContractError')
    } catch (err) {
      expect(err).toBeInstanceOf(ContractError)
      expect((err as ContractError).code).toBe('VALIDATION_FAILED')
    }

    try {
      parseCommandPayload('AppendBillEvents', 1, {}, {
        schemas: { ...COMMAND_PAYLOAD_SCHEMAS, AppendBillEvents: {} },
      })
      expect.unreachable('should throw ContractError')
    } catch (err) {
      expect(err).toBeInstanceOf(ContractError)
      expect((err as ContractError).code).toBe('VALIDATION_FAILED')
    }
  })
})
