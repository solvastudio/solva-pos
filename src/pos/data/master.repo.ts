import type { Transaction } from 'dexie'
import { parseBusinessType } from '~/lib/business-type'
import { buildSearchTokens } from '~/modules/catalog/shared'
import { SolvaDb } from '../db/solva-db'
import { MASTER_STORE_NAMES, type MasterStoreName } from '../db/schema-v1'
import type {
  AppUserRecord,
  CashMasterRecord,
  CategoryRecord,
  LegalEntityRecord,
  OutletReceiptSettingRecord,
  OutletRecord,
  PaymentMethodRecord,
  RegisterInvoicePrefixRecord,
  RolePermissionRecord,
  RoleRecord,
  StaffPinRecord,
  TaxRateHistoryRecord,
  UomRecord,
} from '../db/types'
import { deriveLocalFields } from './derive-local-fields'
import { setMeta } from './meta.repo'

const MASTER_SET = new Set<string>(MASTER_STORE_NAMES)

export interface PullMasterRow {
  entity: string
  op: 'upsert' | 'delete'
  id: string
  payload?: Record<string, unknown>
}

export function buildProductSearchTokens(name: string, code?: string | null): string[] {
  return buildSearchTokens(name, code ?? '')
}

function enrichMasterPayload(
  entity: MasterStoreName,
  id: string,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  return deriveLocalFields(entity, { ...payload, id })
}

/**
 * Applies pulled master entity changes inside an active transaction.
 * Guarded by `tests/arch/pos-data-guard.test.ts`: may ONLY be imported by
 * `src/pos/sync/applier.ts` (and tests).
 */
export async function applyMasterRows(
  tx: Transaction,
  rows: readonly PullMasterRow[],
): Promise<void> {
  const upserts = new Map<MasterStoreName, Record<string, unknown>[]>()
  const deletes = new Map<MasterStoreName, string[]>()

  for (const row of rows) {
    if (row.entity === 'tenant' && row.op === 'upsert' && row.payload) {
      const name = typeof row.payload.name === 'string' ? row.payload.name : ''
      const locale =
        row.payload.default_locale === 'en-US' || row.payload.default_locale === 'id-ID'
          ? row.payload.default_locale
          : 'id-ID'
      if (name) {
        await setMeta(tx, 'tenant', {
          id: row.id,
          name,
          default_locale: locale,
          business_type: parseBusinessType(row.payload.business_type),
        })
      }
      continue
    }

    if (!MASTER_SET.has(row.entity)) {
      continue
    }
    const entity = row.entity as MasterStoreName

    if (row.op === 'delete') {
      const list = deletes.get(entity) ?? []
      list.push(row.id)
      deletes.set(entity, list)
    } else if (row.payload) {
      const list = upserts.get(entity) ?? []
      list.push(enrichMasterPayload(entity, row.id, row.payload))
      upserts.set(entity, list)
    }
  }

  for (const [entity, items] of upserts.entries()) {
    await tx.table(entity).bulkPut(items)
  }

  for (const [entity, ids] of deletes.entries()) {
    await tx.table(entity).bulkDelete(ids)
  }
}

/**
 * Clears all 24 master tables inside a full-resync apply transaction.
 * Never clears `meta`, local transaction stores, `outbox_command`, or `device_log`.
 */
export async function clearMasterStoresInTx(tx: Transaction): Promise<void> {
  for (const storeName of MASTER_STORE_NAMES) {
    await tx.table(storeName).clear()
  }
}

export async function countMasterEntities(
  db: SolvaDb,
  entities: readonly string[],
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const entity of entities) {
    if (entity === 'tenant') {
      const t = await db.meta.get('tenant')
      counts[entity] = t ? 1 : 0
      continue
    }
    if (MASTER_SET.has(entity)) {
      counts[entity] = await db.table(entity).count()
    }
  }
  return counts
}

export async function getOutlet(db: SolvaDb, outletId: string): Promise<OutletRecord | null> {
  const row = await db.outlet.get(outletId)
  return row && !row.deleted_at ? row : null
}

export async function listOutlets(db: SolvaDb): Promise<OutletRecord[]> {
  const rows = await db.outlet.toArray()
  return rows.filter((r) => !r.deleted_at)
}

export async function listRegisters(db: SolvaDb, outletId?: string): Promise<CashMasterRecord[]> {
  const rows = outletId
    ? await db.cash_master.where('outlet_id').equals(outletId).toArray()
    : await db.cash_master.toArray()
  return rows.filter((r) => !r.deleted_at)
}

export async function listActiveStaff(db: SolvaDb): Promise<AppUserRecord[]> {
  const rows = await db.app_user.toArray()
  return rows.filter((r) => r.is_active && !r.deleted_at)
}

export async function getStaffPinForUser(
  db: SolvaDb,
  userId: string,
): Promise<StaffPinRecord | null> {
  const row = await db.staff_pin.where('user_id').equals(userId).first()
  return row && !row.deleted_at ? row : null
}

export async function getRolePermissions(
  db: SolvaDb,
  roleId: string,
): Promise<RolePermissionRecord[]> {
  return db.role_permission.where('role_id').equals(roleId).toArray()
}

export async function listTaxRateHistory(db: SolvaDb): Promise<TaxRateHistoryRecord[]> {
  const rows = await db.tax_rate_history.toArray()
  return rows.filter((r) => !r.deleted_at)
}

export async function listUoms(db: SolvaDb): Promise<UomRecord[]> {
  const rows = await db.uom.toArray()
  return rows.filter((r) => !r.deleted_at)
}

export async function listCategories(db: SolvaDb): Promise<CategoryRecord[]> {
  const rows = await db.category.toArray()
  return rows.filter((r) => !r.deleted_at).sort((a, b) => a.sort_order - b.sort_order)
}

export async function getRoleForUserAtOutlet(
  db: SolvaDb,
  userId: string,
  outletId: string,
): Promise<RoleRecord | null> {
  const links = await db.user_outlet.where('user_id').equals(userId).toArray()
  const active = links.filter((l) => !l.deleted_at)
  const exact = active.find((l) => l.outlet_id === outletId) ?? active.find((l) => !l.outlet_id)
  if (!exact) return null
  const role = await db.role.get(exact.role_id)
  return role && !role.deleted_at ? role : null
}

export async function getLegalEntity(
  db: SolvaDb,
  id: string,
): Promise<LegalEntityRecord | null> {
  const row = await db.legal_entity.get(id)
  return row && !row.deleted_at ? row : null
}

export async function listRegisterPrefixes(
  db: SolvaDb,
  registerId: string,
): Promise<RegisterInvoicePrefixRecord[]> {
  const rows = await db.register_invoice_prefix
    .where('register_id')
    .equals(registerId)
    .toArray()
  return rows.filter((r) => !r.deleted_at)
}

export async function getOutletReceiptSetting(
  db: SolvaDb,
  outletId: string,
): Promise<OutletReceiptSettingRecord | null> {
  const row = await db.outlet_receipt_setting
    .where('outlet_id')
    .equals(outletId)
    .first()
  return row && !row.deleted_at ? row : null
}

export async function listActivePaymentMethods(
  db: SolvaDb,
): Promise<PaymentMethodRecord[]> {
  const rows = await db.payment_method.toArray()
  return rows
    .filter((r) => r.is_active && !r.deleted_at)
    .sort((a, b) => a.sort_order - b.sort_order)
}
