import '@tanstack/react-start/server-only'
import { and, asc, desc, eq, isNull, lte, or } from 'drizzle-orm'
import {
  businessDate,
  isUuid,
  type OutletTimezone,
} from '~/lib/kernel'
import { appendAudit, buildEntityChangeEntry } from '~/modules/audit/public'
import {
  OUTLET_AUDIT_SPEC,
  OUTLET_RECEIPT_SETTING_AUDIT_SPEC,
  PAYMENT_METHOD_AUDIT_SPEC,
} from './audit-specs'
import { writeMaster } from '~/modules/sync/public'
import { withTenant, withTenantReadOnly, type TenantTx } from '~/server/db'
import { AppError, uniqueViolationConstraint } from '~/server/error-classify'
import { listUntaxedCategoryNames } from './category-tax.port'
import {
  addTaxRateSchema,
  savePaymentMethodSchema,
  updateOutletTaxSettingsSchema,
  updateReceiptSettingSchema,
  type OutletReceiptSettingView,
  type OutletTaxSettingsView,
  type PaymentMethodView,
  type TaxRateHistoryView,
} from '../shared'
import {
  identityIdGen,
  requireActorPermission,
  type IdentityAuthActor,
  type IdentityServiceDeps,
} from './code-crypto'
import { assertOutletNotInOperation } from './operation-activity.port'
import { findLegalEntityById } from './legal-entity.repo'
import {
  legalEntity,
  outlet,
  outletReceiptSetting,
  paymentMethod,
  taxRateHistory,
} from './schema'

function nowIso(deps?: IdentityServiceDeps): string {
  return (deps?.nowIso ?? (() => new Date().toISOString()))()
}

function formatRateStr(raw: string | number): string {
  const num = Number(raw)
  return Number.isFinite(num) ? String(num) : String(raw)
}

const paymentMethodColumns = {
  id: paymentMethod.id,
  code: paymentMethod.code,
  name: paymentMethod.name,
  kind: paymentMethod.kind,
  requiresReference: paymentMethod.requiresReference,
  sortOrder: paymentMethod.sortOrder,
  isActive: paymentMethod.isActive,
  version: paymentMethod.version,
}

function toPaymentMethodView<T extends { kind: string }>(
  row: T,
): Omit<T, 'kind'> & { kind: 'CASH' | 'NON_CASH' } {
  return { ...row, kind: row.kind === 'CASH' ? 'CASH' : 'NON_CASH' }
}

function auditIdDeps(ts: string) {
  return { newId: () => identityIdGen.newId(), nowIso: () => ts }
}

async function appendEntityAudit(
  tx: TenantTx,
  entry: ReturnType<typeof buildEntityChangeEntry>,
  ts: string,
): Promise<void> {
  if (entry) await appendAudit(tx, entry, auditIdDeps(ts))
}

/** Loads a live (not soft-deleted) outlet of the tenant or throws a validation error. */
async function loadActiveOutletOrThrow(tx: TenantTx, tenantId: string, outletId: string) {
  const rows = await tx
    .select({
      id: outlet.id,
      legalEntityId: outlet.legalEntityId,
      code: outlet.code,
      name: outlet.name,
      address: outlet.address,
      phone: outlet.phone,
      timezone: outlet.timezone,
      dayCutoffTime: outlet.dayCutoffTime,
      isActive: outlet.isActive,
      taxProfile: outlet.taxProfile,
      priceTaxMode: outlet.priceTaxMode,
      cashRoundingUnit: outlet.cashRoundingUnit,
      serviceChargeEnabled: outlet.serviceChargeEnabled,
      serviceChargeRate: outlet.serviceChargeRate,
      serviceChargeTaxable: outlet.serviceChargeTaxable,
      version: outlet.version,
    })
    .from(outlet)
    .where(and(eq(outlet.tenantId, tenantId), eq(outlet.id, outletId), isNull(outlet.deletedAt)))
    .limit(1)
  const row = rows[0]
  if (!row) {
    throw new AppError('VALIDATION_FAILED', 'Outlet not found')
  }
  return row
}

/** Turns a payment-method unique violation (concurrent save) into the same friendly error as the pre-checks. */
function mapPaymentMethodConflict(err: unknown): Error {
  const constraint = uniqueViolationConstraint(err)
  if (constraint === 'uq_payment_method__single_cash') {
    return new AppError('VALIDATION_FAILED', 'admin.settings.paymentMethods.errSingleCash')
  }
  if (constraint === 'uq_payment_method__tenant_code') {
    return new AppError('VALIDATION_FAILED', 'admin.settings.paymentMethods.errCodeDuplicate')
  }
  return err instanceof Error ? err : new Error(String(err))
}

export async function getOutletFullSettings(
  actor: IdentityAuthActor,
  outletId: string,
): Promise<{
  tax: OutletTaxSettingsView
  receipt: OutletReceiptSettingView | null
  taxRates: TaxRateHistoryView[]
  paymentMethods: PaymentMethodView[]
}> {
  requireActorPermission(actor, 'org.manage', { outletId })
  if (!isUuid(outletId)) {
    throw new AppError('VALIDATION_FAILED', 'Invalid outletId')
  }

  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const outletRows = await tx
      .select({
        id: outlet.id,
        legalEntityId: outlet.legalEntityId,
        taxProfile: outlet.taxProfile,
        priceTaxMode: outlet.priceTaxMode,
        cashRoundingUnit: outlet.cashRoundingUnit,
        serviceChargeEnabled: outlet.serviceChargeEnabled,
        serviceChargeRate: outlet.serviceChargeRate,
        serviceChargeTaxable: outlet.serviceChargeTaxable,
        timezone: outlet.timezone,
        dayCutoffTime: outlet.dayCutoffTime,
        version: outlet.version,
        legalEntityIsPkp: legalEntity.isPkp,
      })
      .from(outlet)
      .innerJoin(
        legalEntity,
        and(
          eq(legalEntity.tenantId, outlet.tenantId),
          eq(legalEntity.id, outlet.legalEntityId),
        ),
      )
      .where(
        and(eq(outlet.tenantId, actor.tenantId), eq(outlet.id, outletId), isNull(outlet.deletedAt)),
      )
      .limit(1)

    const row = outletRows[0]
    if (!row) {
      throw new AppError('VALIDATION_FAILED', 'Outlet not found')
    }

    const receiptRows = await tx
      .select({
        id: outletReceiptSetting.id,
        outletId: outletReceiptSetting.outletId,
        receiptLocale: outletReceiptSetting.receiptLocale,
        headerText: outletReceiptSetting.headerText,
        footerText: outletReceiptSetting.footerText,
        logoSha256: outletReceiptSetting.logoSha256,
        version: outletReceiptSetting.version,
      })
      .from(outletReceiptSetting)
      .where(
        and(
          eq(outletReceiptSetting.tenantId, actor.tenantId),
          eq(outletReceiptSetting.outletId, outletId),
          isNull(outletReceiptSetting.deletedAt),
        ),
      )
      .limit(1)

    const rateRows = await tx
      .select({
        id: taxRateHistory.id,
        taxCode: taxRateHistory.taxCode,
        outletId: taxRateHistory.outletId,
        effectiveFrom: taxRateHistory.effectiveFrom,
        rate: taxRateHistory.rate,
        version: taxRateHistory.version,
      })
      .from(taxRateHistory)
      .where(
        and(
          eq(taxRateHistory.tenantId, actor.tenantId),
          isNull(taxRateHistory.deletedAt),
          or(isNull(taxRateHistory.outletId), eq(taxRateHistory.outletId, outletId)),
        ),
      )
      .orderBy(desc(taxRateHistory.effectiveFrom), asc(taxRateHistory.taxCode))

    const pmRows = await tx
      .select(paymentMethodColumns)
      .from(paymentMethod)
      .where(and(eq(paymentMethod.tenantId, actor.tenantId), isNull(paymentMethod.deletedAt)))
      .orderBy(asc(paymentMethod.sortOrder), asc(paymentMethod.code))

    const receipt = receiptRows[0] ?? null
    return {
      tax: {
        outletId: row.id,
        legalEntityIsPkp: row.legalEntityIsPkp,
        taxProfile: row.taxProfile as OutletTaxSettingsView['taxProfile'],
        priceTaxMode: row.priceTaxMode as OutletTaxSettingsView['priceTaxMode'],
        cashRoundingUnit: row.cashRoundingUnit as OutletTaxSettingsView['cashRoundingUnit'],
        serviceChargeEnabled: row.serviceChargeEnabled,
        serviceChargeRate: formatRateStr(row.serviceChargeRate),
        serviceChargeTaxable: row.serviceChargeTaxable,
        timezone: row.timezone,
        dayCutoffTime: row.dayCutoffTime.slice(0, 5),
        version: row.version,
      },
      receipt: receipt
        ? {
            ...receipt,
            receiptLocale: receipt.receiptLocale === 'en-US' ? 'en-US' : 'id-ID',
          }
        : null,
      taxRates: rateRows.map((r) => ({
        id: r.id,
        taxCode: r.taxCode === 'PB1' ? 'PB1' : 'PPN',
        outletId: r.outletId,
        effectiveFrom: r.effectiveFrom,
        rate: formatRateStr(r.rate),
        version: r.version,
      })),
      paymentMethods: pmRows.map(toPaymentMethodView),
    }
  })
}

export async function updateOutletTaxSettings(
  actor: IdentityAuthActor,
  rawInput: unknown,
  deps?: IdentityServiceDeps,
): Promise<{ version: number }> {
  const input = updateOutletTaxSettingsSchema.parse(rawInput)
  requireActorPermission(actor, 'org.manage', { outletId: input.outletId })

  const rateNum = Number(input.serviceChargeRate)
  if (!Number.isFinite(rateNum) || rateNum < 0 || rateNum > 100) {
    throw new AppError('VALIDATION_FAILED', 'serviceChargeRate must be between 0 and 100')
  }
  const effectiveServiceRate = input.serviceChargeEnabled ? String(rateNum) : '0'
  const ts = nowIso(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const current = await loadActiveOutletOrThrow(tx, actor.tenantId, input.outletId)

    const sameServiceRate = Number(current.serviceChargeRate) === Number(effectiveServiceRate)
    const guardedChanged =
      current.taxProfile !== input.taxProfile ||
      current.priceTaxMode !== input.priceTaxMode ||
      current.cashRoundingUnit !== input.cashRoundingUnit ||
      current.serviceChargeEnabled !== input.serviceChargeEnabled ||
      !sameServiceRate ||
      current.serviceChargeTaxable !== input.serviceChargeTaxable
    if (guardedChanged) {
      await assertOutletNotInOperation(tx, actor.tenantId, input.outletId)
    }

    const le = await findLegalEntityById(tx, actor.tenantId, current.legalEntityId)
    if (input.taxProfile === 'PPN' && !le?.isPkp) {
      throw new AppError(
        'VALIDATION_FAILED',
        'PPN tax profile requires a PKP-registered legal entity',
      )
    }
    if (input.taxProfile === 'PPN_PB1') {
      if (!le?.isPkp) {
        throw new AppError('VALIDATION_FAILED', 'admin.settings.outlet.dualRequiresPkp')
      }
      if (current.taxProfile !== 'PPN_PB1') {
        // Only rates already in effect count: a future rate would leave the register unable to sell.
        const today = businessDate(
          ts,
          current.timezone as OutletTimezone,
          current.dayCutoffTime.slice(0, 5),
        )
        const rates = await tx
          .select({ taxCode: taxRateHistory.taxCode })
          .from(taxRateHistory)
          .where(
            and(
              eq(taxRateHistory.tenantId, actor.tenantId),
              isNull(taxRateHistory.deletedAt),
              or(isNull(taxRateHistory.outletId), eq(taxRateHistory.outletId, input.outletId)),
              lte(taxRateHistory.effectiveFrom, today),
            ),
          )
        const have = new Set(rates.map((r) => r.taxCode))
        if (!have.has('PPN') || !have.has('PB1')) {
          throw new AppError('VALIDATION_FAILED', 'admin.settings.tax.dualRatesMissing')
        }
        const untaxed = await listUntaxedCategoryNames(tx, actor.tenantId)
        if (untaxed.length > 0) {
          throw new AppError('VALIDATION_FAILED', 'admin.settings.tax.dualCategoriesMissing', {
            params: { count: String(untaxed.length), categories: untaxed.slice(0, 5).join(', ') },
          })
        }
      }
    }

    const { version } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      const updated = await tx
        .update(outlet)
        .set({
          taxProfile: input.taxProfile,
          priceTaxMode: input.priceTaxMode,
          cashRoundingUnit: input.cashRoundingUnit,
          serviceChargeEnabled: input.serviceChargeEnabled,
          serviceChargeRate: effectiveServiceRate,
          serviceChargeTaxable: input.serviceChargeTaxable,
          version: w.version,
          updatedAt: ts,
        })
        .where(
          and(
            eq(outlet.tenantId, actor.tenantId),
            eq(outlet.id, input.outletId),
            eq(outlet.version, current.version),
          ),
        )
        .returning({ id: outlet.id })
      if (updated.length !== 1) {
        throw new AppError('VALIDATION_FAILED', 'admin.settings.errConcurrentChange')
      }

      const baseOutlet = {
        id: current.id,
        code: current.code,
        name: current.name,
        isActive: current.isActive,
        timezone: current.timezone,
        dayCutoffTime: current.dayCutoffTime.slice(0, 5),
        legalEntityName: le?.name ?? current.legalEntityId,
        address: current.address,
        phone: current.phone,
      }
      const auditEntry = buildEntityChangeEntry(OUTLET_AUDIT_SPEC, {
        verb: 'updated',
        before: {
          ...baseOutlet,
          priceTaxMode: current.priceTaxMode,
          taxProfile: current.taxProfile,
          cashRoundingUnit: current.cashRoundingUnit,
          serviceChargeEnabled: current.serviceChargeEnabled,
          serviceChargeRate: formatRateStr(current.serviceChargeRate),
          serviceChargeTaxable: current.serviceChargeTaxable,
        },
        after: {
          ...baseOutlet,
          priceTaxMode: input.priceTaxMode,
          taxProfile: input.taxProfile,
          cashRoundingUnit: input.cashRoundingUnit,
          serviceChargeEnabled: input.serviceChargeEnabled,
          serviceChargeRate: formatRateStr(effectiveServiceRate),
          serviceChargeTaxable: input.serviceChargeTaxable,
        },
        outletId: input.outletId,
        actorUserId: actor.appUserId,
        occurredAt: ts,
      })
      await appendEntityAudit(tx, auditEntry, ts)
      return true
    })

    return { version }
  })
}

export async function addTaxRate(
  actor: IdentityAuthActor,
  rawInput: unknown,
  deps?: IdentityServiceDeps,
): Promise<{ id: string; version: number }> {
  const input = addTaxRateSchema.parse(rawInput)
  if (input.outletId) {
    requireActorPermission(actor, 'org.manage', { outletId: input.outletId })
  } else {
    requireActorPermission(actor, 'org.manage')
    if (actor.outletIds !== null) {
      throw new AppError('FORBIDDEN', 'Only tenant-wide owners can create global default tax rates')
    }
  }

  const rateNum = Number(input.rate)
  if (!Number.isFinite(rateNum) || rateNum < 0 || rateNum > 100) {
    throw new AppError('VALIDATION_FAILED', 'Tax rate must be between 0 and 100')
  }

  const ts = nowIso(deps)

  return withTenant(actor.tenantId, async (tx) => {
    let tz: OutletTimezone = 'Asia/Jakarta'
    let cutoff = '00:00'
    if (input.outletId) {
      const outletRow = await loadActiveOutletOrThrow(tx, actor.tenantId, input.outletId)
      tz = outletRow.timezone as OutletTimezone
      cutoff = outletRow.dayCutoffTime.slice(0, 5)
    }

    const todayBDate = businessDate(ts, tz, cutoff)
    if (input.effectiveFrom < todayBDate) {
      throw new AppError(
        'VALIDATION_FAILED',
        `effective_from ${input.effectiveFrom} cannot be before today (${todayBDate})`,
      )
    }

    const duplicate = await tx
      .select({ id: taxRateHistory.id })
      .from(taxRateHistory)
      .where(
        and(
          eq(taxRateHistory.tenantId, actor.tenantId),
          eq(taxRateHistory.taxCode, input.taxCode),
          input.outletId
            ? eq(taxRateHistory.outletId, input.outletId)
            : isNull(taxRateHistory.outletId),
          eq(taxRateHistory.effectiveFrom, input.effectiveFrom),
        ),
      )
      .limit(1)

    if (duplicate[0]) {
      throw new AppError(
        'VALIDATION_FAILED',
        'A tax rate already exists for that effective date; historical rows cannot be overwritten',
      )
    }

    const newId = identityIdGen.newId()
    const { version } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      await tx.insert(taxRateHistory).values({
        id: newId,
        tenantId: actor.tenantId,
        taxCode: input.taxCode,
        outletId: input.outletId,
        effectiveFrom: input.effectiveFrom,
        rate: String(rateNum),
        version: w.version,
        createdAt: ts,
        updatedAt: ts,
      })

      await appendAudit(
        tx,
        {
          action: 'tax_rate.changed',
          entityType: 'tax_rate_history',
          entityId: newId,
          outletId: input.outletId,
          actorUserId: actor.appUserId,
          occurredAt: ts,
          afterData: {
            tax_code: input.taxCode,
            outlet_id: input.outletId,
            effective_from: input.effectiveFrom,
            rate: String(rateNum),
          },
        },
        auditIdDeps(ts),
      )
      return true
    })

    return { id: newId, version }
  })
}

export async function updateReceiptSetting(
  actor: IdentityAuthActor,
  rawInput: unknown,
  deps?: IdentityServiceDeps,
): Promise<{ id: string; version: number }> {
  const input = updateReceiptSettingSchema.parse(rawInput)
  requireActorPermission(actor, 'org.manage', { outletId: input.outletId })

  const headerText = input.headerText?.trim() ? input.headerText.trim() : null
  const footerText = input.footerText?.trim() ? input.footerText.trim() : null
  const ts = nowIso(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const outletName = (await loadActiveOutletOrThrow(tx, actor.tenantId, input.outletId)).name

    const existingRows = await tx
      .select({
        id: outletReceiptSetting.id,
        receiptLocale: outletReceiptSetting.receiptLocale,
        headerText: outletReceiptSetting.headerText,
        footerText: outletReceiptSetting.footerText,
        version: outletReceiptSetting.version,
      })
      .from(outletReceiptSetting)
      .where(
        and(
          eq(outletReceiptSetting.tenantId, actor.tenantId),
          eq(outletReceiptSetting.outletId, input.outletId),
        ),
      )
      .limit(1)

    const existing = existingRows[0]
    const settingId = existing?.id ?? identityIdGen.newId()

    const { version } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      if (existing) {
        const updated = await tx
          .update(outletReceiptSetting)
          .set({
            receiptLocale: input.receiptLocale,
            headerText,
            footerText,
            version: w.version,
            updatedAt: ts,
            deletedAt: null,
          })
          .where(
            and(
              eq(outletReceiptSetting.tenantId, actor.tenantId),
              eq(outletReceiptSetting.id, existing.id),
              eq(outletReceiptSetting.version, existing.version),
            ),
          )
          .returning({ id: outletReceiptSetting.id })
        if (updated.length !== 1) {
          throw new AppError('VALIDATION_FAILED', 'admin.settings.errConcurrentChange')
        }
      } else {
        await tx.insert(outletReceiptSetting).values({
          id: settingId,
          tenantId: actor.tenantId,
          outletId: input.outletId,
          receiptLocale: input.receiptLocale,
          headerText,
          footerText,
          version: w.version,
          createdAt: ts,
          updatedAt: ts,
        })
      }

      const auditEntry = buildEntityChangeEntry(OUTLET_RECEIPT_SETTING_AUDIT_SPEC, {
        verb: existing ? 'updated' : 'created',
        before: existing
          ? {
              id: existing.id,
              outletId: input.outletId,
              outletName,
              headerText: existing.headerText,
              footerText: existing.footerText,
              receiptLocale: existing.receiptLocale,
            }
          : null,
        after: {
          id: settingId,
          outletId: input.outletId,
          outletName,
          headerText,
          footerText,
          receiptLocale: input.receiptLocale,
        },
        outletId: input.outletId,
        actorUserId: actor.appUserId,
        occurredAt: ts,
      })
      await appendEntityAudit(tx, auditEntry, ts)
      return true
    })

    return { id: settingId, version }
  })
}

export async function listPaymentMethods(actor: IdentityAuthActor): Promise<PaymentMethodView[]> {
  requireActorPermission(actor, 'org.manage')
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const rows = await tx
      .select(paymentMethodColumns)
      .from(paymentMethod)
      .where(and(eq(paymentMethod.tenantId, actor.tenantId), isNull(paymentMethod.deletedAt)))
      .orderBy(asc(paymentMethod.sortOrder), asc(paymentMethod.code))

    return rows.map(toPaymentMethodView)
  })
}

export async function savePaymentMethod(
  actor: IdentityAuthActor,
  rawInput: unknown,
  deps?: IdentityServiceDeps,
): Promise<{ id: string; version: number }> {
  requireActorPermission(actor, 'org.manage')
  if (actor.outletIds !== null) {
    throw new AppError('FORBIDDEN', 'Only tenant-wide owners can manage tenant payment methods')
  }

  const input = savePaymentMethodSchema.parse(rawInput)
  const ts = nowIso(deps)

  return withTenant(actor.tenantId, async (tx) => {
    const allMethods = await tx
      .select(paymentMethodColumns)
      .from(paymentMethod)
      .where(and(eq(paymentMethod.tenantId, actor.tenantId), isNull(paymentMethod.deletedAt)))

    const existing = input.id ? allMethods.find((m) => m.id === input.id) : null
    if (input.id && !existing) {
      throw new AppError('VALIDATION_FAILED', 'admin.settings.paymentMethods.errNotFound')
    }
    // An edit must carry the version the caller read; a missing or older version is a stale edit.
    if (existing && existing.version !== input.expectedVersion) {
      throw new AppError(
        'VALIDATION_FAILED',
        'admin.settings.paymentMethods.errVersionConflict',
      )
    }
    // The code is copied into every sale payment, so it is fixed once the method exists.
    if (existing && existing.code !== input.code) {
      throw new AppError('VALIDATION_FAILED', 'admin.settings.paymentMethods.errCodeLocked')
    }

    const otherCash = allMethods.find((m) => m.kind === 'CASH' && m.id !== input.id)
    if (input.kind === 'CASH' && otherCash) {
      throw new AppError('VALIDATION_FAILED', 'admin.settings.paymentMethods.errSingleCash')
    }
    if (input.kind === 'CASH' && !input.isActive) {
      throw new AppError('VALIDATION_FAILED', 'admin.settings.paymentMethods.errCashInactive')
    }
    if (existing && existing.kind === 'CASH' && input.kind !== 'CASH') {
      throw new AppError('VALIDATION_FAILED', 'admin.settings.paymentMethods.errCashKindLocked')
    }

    const codeDup = allMethods.find((m) => m.code === input.code && m.id !== input.id)
    if (codeDup) {
      throw new AppError('VALIDATION_FAILED', 'admin.settings.paymentMethods.errCodeDuplicate')
    }

    const pmId = existing?.id ?? identityIdGen.newId()
    const { version } = await writeMaster(tx, { actorUserId: actor.appUserId }, async (w) => {
      if (existing) {
        const updated = await tx
          .update(paymentMethod)
          .set({
            code: input.code,
            name: input.name,
            kind: input.kind,
            requiresReference: input.requiresReference,
            sortOrder: input.sortOrder,
            isActive: input.isActive,
            version: w.version,
            updatedAt: ts,
          })
          .where(
            and(
              eq(paymentMethod.tenantId, actor.tenantId),
              eq(paymentMethod.id, existing.id),
              eq(paymentMethod.version, existing.version),
            ),
          )
          .returning({ id: paymentMethod.id })
        if (updated.length !== 1) {
          throw new AppError('VALIDATION_FAILED', 'admin.settings.paymentMethods.errVersionConflict')
        }
      } else {
        await tx.insert(paymentMethod).values({
          id: pmId,
          tenantId: actor.tenantId,
          code: input.code,
          name: input.name,
          kind: input.kind,
          requiresReference: input.requiresReference,
          sortOrder: input.sortOrder,
          isActive: input.isActive,
          version: w.version,
          createdAt: ts,
          updatedAt: ts,
        })
      }

      const auditEntry = buildEntityChangeEntry(PAYMENT_METHOD_AUDIT_SPEC, {
        verb: existing ? 'updated' : 'created',
        before: existing
          ? {
              id: existing.id,
              code: existing.code,
              kind: existing.kind,
              name: existing.name,
              requiresReference: existing.requiresReference,
              sortOrder: existing.sortOrder,
              isActive: existing.isActive,
            }
          : null,
        after: {
          id: pmId,
          code: input.code,
          kind: input.kind,
          name: input.name,
          requiresReference: input.requiresReference,
          sortOrder: input.sortOrder,
          isActive: input.isActive,
        },
        actorUserId: actor.appUserId,
        occurredAt: ts,
      })
      await appendEntityAudit(tx, auditEntry, ts)
      return true
    })

    return { id: pmId, version }
  }).catch((err: unknown) => {
    throw mapPaymentMethodConflict(err)
  })
}
