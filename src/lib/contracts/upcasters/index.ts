import type { z } from 'zod'
import {
  identityStep,
  liftAppendBillEventsToV2,
  liftFinalizeSaleToV2,
} from '../commands/snapshot-v2'
import type { CommandType } from '../enums'

export type PayloadUpcasterFn = (payload: unknown) => unknown
export type CommandUpcasterMap = Partial<Record<CommandType, Record<number, PayloadUpcasterFn>>>
export type CommandUpcasterSchemaRegistry = Partial<Record<CommandType, Record<number, z.ZodType>>>

/**
 * Server-side command payload upcasters (`storedVersion -> storedVersion + 1`).
 *
 * Contract evolution rules (AD-29, SCHEMA §2.5):
 * - Upcaster runs on the server so old supported command versions or historical stored payloads can always be lifted
 *   to the latest in-memory representation without mutating historical DB logs (`upcaster != migrator`).
 * - Keep all prior schemas and golden fixtures intact forever.
 * - v2 (BR-CAT-044): FinalizeSale lines and ITEM_ADDED events gain product_type/track_stock;
 *   other command types are unchanged (identity step).
 */
export const UPCASTERS: CommandUpcasterMap = {
  FinalizeSale: { 1: liftFinalizeSaleToV2 },
  VoidSale: { 1: identityStep },
  FinalizeCreditNote: { 1: identityStep },
  OpenShift: { 1: identityStep },
  CorrectOpeningCash: { 1: identityStep },
  RecordCashMovement: { 1: identityStep },
  CloseShift: { 1: identityStep },
  AppendAudit: { 1: identityStep },
  AppendBillEvents: { 1: liftAppendBillEventsToV2 },
  HandOverBill: { 1: identityStep },
  AcceptBill: { 1: identityStep },
  CancelBillHandover: { 1: identityStep },
  ReportPinState: { 1: identityStep },
  ReportUnknownBarcodes: { 1: identityStep },
}

export interface UpcastOptions {
  upcasters?: CommandUpcasterMap
  targetVersion?: number
}

/**
 * Lifts a validated `version` command payload up to `targetVersion` (or current latest if already latest).
 */
export function upcastStoredPayload(
  type: CommandType,
  version: number,
  payload: unknown,
  options?: UpcastOptions,
): unknown {
  if (!Number.isInteger(version) || version < 1) {
    throw new Error(`Invalid stored payload version for ${type}: ${version}`)
  }

  const targetVersion = options?.targetVersion ?? version
  if (version > targetVersion) {
    throw new Error(`Cannot downcast ${type} payload from v${version} to v${targetVersion}`)
  }

  const upcasters = options?.upcasters ?? UPCASTERS
  let current = payload

  for (let v = version; v < targetVersion; v += 1) {
    const step = upcasters[type]?.[v]
    if (!step) {
      throw new Error(`Missing server upcaster for ${type} from v${v} to v${v + 1}`)
    }
    current = step(current)
  }

  return current
}
