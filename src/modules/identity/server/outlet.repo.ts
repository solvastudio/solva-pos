import '@tanstack/react-start/server-only'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { MasterWriter } from '~/modules/sync/public'
import type { TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { cashMaster, legalEntity, outlet, outletReceiptSetting } from './schema'

export interface OutletDbRow {
  id: string
  legalEntityId: string
  legalEntityName: string
  code: string
  name: string
  address: string | null
  phone: string | null
  timezone: string
  dayCutoffTime: string
  priceTaxMode: string
  taxProfile: string
  isActive: boolean
  version: number
}

function selectOutlets(tx: TenantTx) {
  return tx
    .select({
      id: outlet.id,
      legalEntityId: outlet.legalEntityId,
      legalEntityName: legalEntity.name,
      code: outlet.code,
      name: outlet.name,
      address: outlet.address,
      phone: outlet.phone,
      timezone: outlet.timezone,
      dayCutoffTime: outlet.dayCutoffTime,
      priceTaxMode: outlet.priceTaxMode,
      taxProfile: outlet.taxProfile,
      isActive: outlet.isActive,
      version: outlet.version,
    })
    .from(outlet)
    .innerJoin(
      legalEntity,
      and(
        eq(legalEntity.tenantId, outlet.tenantId),
        eq(legalEntity.id, outlet.legalEntityId),
      ),
    )
}

export async function listOutletsRows(
  tx: TenantTx,
  tenantId: string,
  allowedOutletIds: readonly string[] | null,
): Promise<OutletDbRow[]> {
  if (Array.isArray(allowedOutletIds) && allowedOutletIds.length === 0) {
    return []
  }

  const conditions = [eq(outlet.tenantId, tenantId), isNull(outlet.deletedAt)]
  if (Array.isArray(allowedOutletIds)) {
    conditions.push(inArray(outlet.id, [...allowedOutletIds]))
  }

  return selectOutlets(tx)
    .where(and(...conditions))
    .orderBy(asc(outlet.code), asc(outlet.name))
}

export async function findOutletById(
  tx: TenantTx,
  tenantId: string,
  outletId: string,
): Promise<OutletDbRow | null> {
  const rows = await selectOutlets(tx)
    .where(
      and(
        eq(outlet.tenantId, tenantId),
        eq(outlet.id, outletId),
        isNull(outlet.deletedAt),
      ),
    )
    .limit(1)
  return rows[0] ?? null
}

/** Current IANA time zone of an outlet; used to fill snapshots when a device omits `outlet_timezone`. */
export async function getOutletTimezone(
  tx: TenantTx,
  tenantId: string,
  outletId: string,
): Promise<'Asia/Jakarta' | 'Asia/Makassar' | 'Asia/Jayapura'> {
  const row = await findOutletById(tx, tenantId, outletId)
  if (!row) {
    throw new AppError('VALIDATION_FAILED', 'Outlet not found')
  }
  return row.timezone as 'Asia/Jakarta' | 'Asia/Makassar' | 'Asia/Jayapura'
}

/** Whether the outlet and the register are switched off (BR-TNT-006). Unknown rows count as active. */
export async function getUnitInactivity(
  tx: TenantTx,
  tenantId: string,
  outletId: string,
  registerId: string,
): Promise<{ outletInactive: boolean; registerInactive: boolean }> {
  const outletRow = await findOutletById(tx, tenantId, outletId)
  const registerRows = await tx
    .select({ status: cashMaster.status })
    .from(cashMaster)
    .where(and(eq(cashMaster.tenantId, tenantId), eq(cashMaster.id, registerId)))
    .limit(1)
  return {
    outletInactive: outletRow?.isActive === false,
    registerInactive: registerRows[0]?.status === 'INACTIVE',
  }
}

/** Rejects new inbound activity on an inactive outlet (BR-TNT-006). */
export async function assertOutletActive(
  tx: TenantTx,
  tenantId: string,
  outletId: string,
  messageKey: string,
): Promise<void> {
  const row = await findOutletById(tx, tenantId, outletId)
  if (row && !row.isActive) {
    throw new AppError('VALIDATION_FAILED', messageKey)
  }
}

/** True when any active outlet of the tenant charges PPN and PB1 together (BR-TAX-011). */
export async function tenantHasDualTaxOutlet(tx: TenantTx, tenantId: string): Promise<boolean> {
  const rows = await tx
    .select({ id: outlet.id })
    .from(outlet)
    .where(and(eq(outlet.tenantId, tenantId), eq(outlet.taxProfile, 'PPN_PB1'), isNull(outlet.deletedAt)))
    .limit(1)
  return rows.length > 0
}

export async function findOutletByCode(
  tx: TenantTx,
  tenantId: string,
  code: string,
): Promise<{ id: string } | null> {
  const rows = await tx
    .select({ id: outlet.id })
    .from(outlet)
    .where(and(eq(outlet.tenantId, tenantId), eq(outlet.code, code)))
    .limit(1)
  return rows[0] ?? null
}

/** Finds a live outlet whose name matches case-insensitively (BR-TNT-005). */
export async function findOutletByNameKey(
  tx: TenantTx,
  tenantId: string,
  nameKey: string,
): Promise<{ id: string } | null> {
  const rows = await tx
    .select({ id: outlet.id })
    .from(outlet)
    .where(
      and(
        eq(outlet.tenantId, tenantId),
        sql`lower(${outlet.name}) = ${nameKey}`,
        isNull(outlet.deletedAt),
      ),
    )
    .limit(1)
  return rows[0] ?? null
}

export async function insertOutletAndReceiptSettingRows(
  tx: TenantTx,
  writer: MasterWriter,
  params: {
    outletId: string
    receiptSettingId: string
    legalEntityId: string
    code: string
    name: string
    address: string | null
    phone: string | null
    timezone: string
    dayCutoffTime: string
    priceTaxMode: string
    taxProfile: string
    nowIso: string
  },
): Promise<void> {
  await tx.insert(outlet).values({
    id: params.outletId,
    tenantId: writer.tenantId,
    legalEntityId: params.legalEntityId,
    code: params.code,
    name: params.name,
    address: params.address,
    phone: params.phone,
    timezone: params.timezone,
    dayCutoffTime: params.dayCutoffTime,
    priceTaxMode: params.priceTaxMode,
    taxProfile: params.taxProfile,
    isActive: true,
    version: writer.version,
    createdAt: params.nowIso,
    updatedAt: params.nowIso,
    createdBy: writer.actorUserId,
    updatedBy: writer.actorUserId,
  })

  await tx.insert(outletReceiptSetting).values({
    id: params.receiptSettingId,
    tenantId: writer.tenantId,
    outletId: params.outletId,
    receiptLocale: 'id-ID',
    version: writer.version,
    createdAt: params.nowIso,
    updatedAt: params.nowIso,
    createdBy: writer.actorUserId,
    updatedBy: writer.actorUserId,
  })
}

export async function updateOutletRow(
  tx: TenantTx,
  writer: MasterWriter,
  params: {
    id: string
    name: string
    address: string | null
    phone: string | null
    timezone: string
    dayCutoffTime: string
    isActive: boolean
    nowIso: string
  },
): Promise<void> {
  await tx
    .update(outlet)
    .set({
      name: params.name,
      address: params.address,
      phone: params.phone,
      timezone: params.timezone,
      dayCutoffTime: params.dayCutoffTime,
      isActive: params.isActive,
      version: writer.version,
      updatedAt: params.nowIso,
      updatedBy: writer.actorUserId,
    })
    .where(
      and(
        eq(outlet.tenantId, writer.tenantId),
        eq(outlet.id, params.id),
        isNull(outlet.deletedAt),
      ),
    )
}
