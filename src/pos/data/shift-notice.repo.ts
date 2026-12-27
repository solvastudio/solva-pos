import type { Transaction } from 'dexie'
import type { SolvaDb } from '../db/solva-db'
import type { MetaValueMap } from '../db/types'
import { getMeta, setMeta } from './meta.repo'

export type ShiftClosedNoticeEntry = MetaValueMap['shift_closed_notice'][number]

export async function addShiftClosedNotice(
  db: SolvaDb | Transaction,
  notice: ShiftClosedNoticeEntry,
): Promise<void> {
  const existing = (await getMeta(db, 'shift_closed_notice')) ?? []
  const next = [...existing.filter((n) => n.shift_id !== notice.shift_id), notice]
  await setMeta(db, 'shift_closed_notice', next)
}

export async function removeShiftClosedNotice(
  db: SolvaDb,
  shiftId: string,
): Promise<void> {
  const existing = (await getMeta(db, 'shift_closed_notice')) ?? []
  const next = existing.filter((n) => n.shift_id !== shiftId)
  await setMeta(db, 'shift_closed_notice', next)
}
