import '@tanstack/react-start/server-only'
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { buildFeedSource, omitWireColumns, type FeedSource } from '~/modules/sync/public'
import { staffPin } from './pin-schema'
import {
  appUser,
  cashMaster,
  featureFlag,
  legalEntity,
  outlet,
  outletReceiptSetting,
  paymentMethod,
  registerInvoicePrefix,
  role,
  rolePermission,
  taxRateHistory,
  tenant,
  userOutlet,
} from './schema'

function encodeBytesBase64Url(val: unknown): unknown {
  if (Buffer.isBuffer(val)) return val.toString('base64url')
  if (val instanceof Uint8Array) return Buffer.from(val).toString('base64url')
  return val
}

/**
 * Constructs `FeedSource` adapters for all 12 Identity master entities in sync-order,
 * enforcing device/outlet scope and stripping internal or sensitive columns.
 */
export function identityFeedSources(): FeedSource[] {
  return [
    buildFeedSource({
      entity: 'tenant',
      table: tenant,
      columns: {
        id: tenant.id,
        tenantId: tenant.id,
        version: tenant.version,
        deletedAt: null,
      },
      selectScopeWhere: (scope) => eq(tenant.id, scope.tenantId),
      inScope: (row, scope) => row.id === scope.tenantId,
      project: (row) => omitWireColumns(row, ['auth_org_id']),
    }),

    buildFeedSource({
      entity: 'legal_entity',
      table: legalEntity,
      columns: {
        id: legalEntity.id,
        tenantId: legalEntity.tenantId,
        version: legalEntity.version,
        deletedAt: legalEntity.deletedAt,
      },
    }),

    buildFeedSource({
      entity: 'outlet',
      table: outlet,
      columns: {
        id: outlet.id,
        tenantId: outlet.tenantId,
        version: outlet.version,
        deletedAt: outlet.deletedAt,
      },
      selectScopeWhere: (scope) => eq(outlet.id, scope.outletId),
      inScope: (row, scope) => row.id === scope.outletId,
      // PostgreSQL time columns return HH:MM:SS; the client uses HH:MM (same as enrollment).
      project: (row) => ({
        ...row,
        day_cutoff_time: String(row.day_cutoff_time ?? '00:00').slice(0, 5),
      }),
    }),

    buildFeedSource({
      entity: 'outlet_receipt_setting',
      table: outletReceiptSetting,
      columns: {
        id: outletReceiptSetting.id,
        tenantId: outletReceiptSetting.tenantId,
        version: outletReceiptSetting.version,
        deletedAt: outletReceiptSetting.deletedAt,
      },
      selectScopeWhere: (scope) => eq(outletReceiptSetting.outletId, scope.outletId),
      inScope: (row, scope) => row.outlet_id === scope.outletId,
      project: (row) => omitWireColumns(row, ['logo_object_key']),
    }),

    buildFeedSource({
      entity: 'cash_master',
      table: cashMaster,
      columns: {
        id: cashMaster.id,
        tenantId: cashMaster.tenantId,
        version: cashMaster.version,
        deletedAt: cashMaster.deletedAt,
      },
      selectScopeWhere: (scope) => eq(cashMaster.outletId, scope.outletId),
      inScope: (row, scope) => row.outlet_id === scope.outletId,
    }),

    buildFeedSource({
      entity: 'register_invoice_prefix',
      table: registerInvoicePrefix,
      columns: {
        id: registerInvoicePrefix.id,
        tenantId: registerInvoicePrefix.tenantId,
        version: registerInvoicePrefix.version,
        deletedAt: registerInvoicePrefix.deletedAt,
      },
      snapshotScopeWhere: (scope) => eq(registerInvoicePrefix.registerId, scope.registerId),
      inScope: (row, scope) => row.register_id === scope.registerId,
    }),

    buildFeedSource({
      entity: 'tax_rate_history',
      table: taxRateHistory,
      columns: {
        id: taxRateHistory.id,
        tenantId: taxRateHistory.tenantId,
        version: taxRateHistory.version,
        deletedAt: taxRateHistory.deletedAt,
      },
      snapshotScopeWhere: (scope) =>
        or(eq(taxRateHistory.outletId, scope.outletId), isNull(taxRateHistory.outletId)),
      inScope: (row, scope) => row.outlet_id === null || row.outlet_id === scope.outletId,
    }),

    buildFeedSource({
      entity: 'payment_method',
      table: paymentMethod,
      columns: {
        id: paymentMethod.id,
        tenantId: paymentMethod.tenantId,
        version: paymentMethod.version,
        deletedAt: paymentMethod.deletedAt,
      },
    }),

    buildFeedSource({
      entity: 'feature_flag',
      table: featureFlag,
      columns: {
        id: featureFlag.id,
        tenantId: featureFlag.tenantId,
        version: featureFlag.version,
        deletedAt: featureFlag.deletedAt,
      },
      purgeBelowFloor: true,
      project: (row) =>
        omitWireColumns(row, ['tenant_id', 'created_at', 'updated_at', 'deleted_at', 'note']),
    }),

    buildFeedSource({
      entity: 'role',
      table: role,
      columns: {
        id: role.id,
        tenantId: role.tenantId,
        version: role.version,
        deletedAt: role.deletedAt,
      },
    }),

    buildFeedSource({
      entity: 'role_permission',
      table: rolePermission,
      columns: {
        id: rolePermission.id,
        tenantId: rolePermission.tenantId,
        version: rolePermission.version,
        deletedAt: rolePermission.deletedAt,
      },
    }),

    buildFeedSource({
      entity: 'app_user',
      table: appUser,
      columns: {
        id: appUser.id,
        tenantId: appUser.tenantId,
        version: appUser.version,
        deletedAt: appUser.deletedAt,
      },
      liveOnlyWhere: (scope) =>
        and(
          eq(appUser.membershipStatus, 'ACTIVE'),
          eq(appUser.isActive, true),
          sql`EXISTS (
            SELECT 1 FROM user_outlet uo
            WHERE uo.tenant_id = ${scope.tenantId}::uuid
              AND uo.user_id = ${appUser.id}
              AND uo.deleted_at IS NULL
              AND (uo.outlet_id = ${scope.outletId}::uuid OR uo.outlet_id IS NULL)
          )`,
        ),
      inScopeBatch: async (rows, scope, tx) => {
        const candidateIds = rows
          .filter((row) => row.membership_status === 'ACTIVE' && row.is_active === true)
          .map((row) => String(row.id))
        if (candidateIds.length === 0) return new Set<string>()
        const linked = await tx
          .select({ userId: userOutlet.userId })
          .from(userOutlet)
          .where(
            and(
              eq(userOutlet.tenantId, scope.tenantId),
              inArray(userOutlet.userId, candidateIds),
              isNull(userOutlet.deletedAt),
              or(eq(userOutlet.outletId, scope.outletId), isNull(userOutlet.outletId)),
            ),
          )
        return new Set(linked.map((r) => String(r.userId).toLowerCase()))
      },
      project: (row) => omitWireColumns(row, ['auth_user_id', 'membership_status']),
    }),

    buildFeedSource({
      entity: 'user_outlet',
      table: userOutlet,
      columns: {
        id: userOutlet.id,
        tenantId: userOutlet.tenantId,
        version: userOutlet.version,
        deletedAt: userOutlet.deletedAt,
      },
      snapshotScopeWhere: (scope) =>
        or(eq(userOutlet.outletId, scope.outletId), isNull(userOutlet.outletId)),
      liveOnlyWhere: (scope) =>
        sql`EXISTS (
          SELECT 1 FROM app_user au
          WHERE au.tenant_id = ${scope.tenantId}::uuid
            AND au.id = ${userOutlet.userId}
            AND au.deleted_at IS NULL
            AND au.membership_status = 'ACTIVE'
            AND au.is_active = true
        )`,
      inScopeBatch: async (rows, scope, tx) => {
        const candidates = rows.filter(
          (row) => row.outlet_id === null || row.outlet_id === scope.outletId,
        )
        if (candidates.length === 0) return new Set<string>()
        const activeUsers = await tx
          .select({ id: appUser.id })
          .from(appUser)
          .where(
            and(
              eq(appUser.tenantId, scope.tenantId),
              inArray(appUser.id, [...new Set(candidates.map((row) => String(row.user_id)))]),
              isNull(appUser.deletedAt),
              eq(appUser.membershipStatus, 'ACTIVE'),
              eq(appUser.isActive, true),
            ),
          )
        const activeUserIds = new Set(activeUsers.map((u) => String(u.id).toLowerCase()))
        return new Set(
          candidates
            .filter((row) => activeUserIds.has(String(row.user_id).toLowerCase()))
            .map((row) => String(row.id)),
        )
      },
    }),

    buildFeedSource({
      entity: 'staff_pin',
      table: staffPin,
      columns: {
        id: staffPin.id,
        tenantId: staffPin.tenantId,
        version: staffPin.version,
        deletedAt: staffPin.deletedAt,
      },
      selectScopeWhere: (scope) => eq(staffPin.deviceId, scope.deviceId),
      inScope: (row, scope) => row.device_id === scope.deviceId,
      project: (row) => {
        const clean = omitWireColumns(row, ['tenant_id', 'device_id', 'created_at'])
        return {
          ...clean,
          device_salt: encodeBytesBase64Url(clean.device_salt),
          pin_hash: encodeBytesBase64Url(clean.pin_hash),
          kdf_salt: encodeBytesBase64Url(clean.kdf_salt),
        }
      },
    }),
  ]
}
