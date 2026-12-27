import '@tanstack/react-start/server-only'
import type { ClosedShiftBlock } from '~/lib/contracts'
import type { TenantTx } from '~/server/db'

export interface ClosedShiftReader {
  read(
    tx: TenantTx,
    input: { tenantId: string; registerId: string; shiftId: string },
  ): Promise<ClosedShiftBlock | null>
}

let registeredReader: ClosedShiftReader | null = null

export function registerClosedShiftReader(reader: ClosedShiftReader): void {
  registeredReader = reader
}

export function __clearClosedShiftReaderForTests(): void {
  registeredReader = null
}

export async function readClosedShift(
  tx: TenantTx,
  input: { tenantId: string; registerId: string; shiftId: string },
): Promise<ClosedShiftBlock | null> {
  if (!registeredReader) return null
  return registeredReader.read(tx, input)
}
