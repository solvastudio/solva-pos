import type { TFunction } from 'i18next'
import type { LocaleId } from '~/lib/kernel'
import { asJsonObject, isAuditEntityType, type AuditLogView } from '~/modules/audit/shared'
import {
  actionLabel,
  actorLabel,
  diffRows,
  entityTypeLabel,
  entryLabel,
  fieldLabel,
  formatAuditValue,
} from './audit-format'

/** One human sentence for an audit row, rendered at read time in the viewer's language (BR-AUD-005). */
export function describeAuditEntry(row: AuditLogView, t: TFunction, locale: LocaleId): string {
  const actor = actorLabel(t, row)
  const label = entryLabel(row)
  const before = asJsonObject(row.beforeData)
  const after = asJsonObject(row.afterData)

  switch (row.action) {
    case 'price.changed': {
      if (after?.source === 'csv_import') return t('admin.audit.sentence.importSummary', { actor, label })
      const b = before?.price
      const a = after?.price
      if (typeof b === 'number' && typeof a === 'number') {
        return t('admin.audit.sentence.priceChanged', {
          actor,
          label,
          before: formatAuditValue(t, locale, 'price', b),
          after: formatAuditValue(t, locale, 'price', a),
        })
      }
      if (typeof a === 'number') {
        return t('admin.audit.sentence.priceSet', {
          actor,
          label,
          after: formatAuditValue(t, locale, 'price', a),
        })
      }
      break
    }
    case 'availability.changed': {
      if (after?.source === 'csv_import') return t('admin.audit.sentence.importSummary', { actor, label })
      const status = after?.status
      if (typeof status === 'string') {
        return t('admin.audit.sentence.availabilityChanged', {
          actor,
          label,
          status: formatAuditValue(t, locale, 'status', status),
        })
      }
      break
    }
    case 'catalog.changed': {
      if (row.entityType === 'catalog_import' || after?.source === 'csv_import') {
        return t('admin.audit.sentence.importSummary', { actor, label })
      }
      break
    }
    case 'catalog.exported': {
      const kindCode = typeof after?.kind === 'string' ? after.kind : ''
      const kind = t(`admin.catalog.export.kind.${kindCode}`, { defaultValue: kindCode })
      const rowCount = typeof after?.rowCount === 'number' ? after.rowCount : 0
      return t('admin.audit.sentence.exportSummary', { actor, kind, rowCount })
    }
    case 'sale.void':
      return t('admin.audit.sentence.saleVoid', { actor, label })
    case 'shift.variance': {
      const variance = after?.variance
      if (typeof variance === 'number') {
        return t('admin.audit.sentence.shiftVariance', {
          actor,
          amount: formatAuditValue(t, locale, 'variance', variance),
        })
      }
      break
    }
    case 'auth.login_succeeded':
      return t('admin.audit.sentence.authLoginSucceeded', { actor })
    case 'auth.logout':
      return t('admin.audit.sentence.authLogout', { actor })
    case 'auth.password_changed':
      return t('admin.audit.sentence.authPasswordChanged', { actor })
    case 'auth.login_failed_burst': {
      const failures = after?.failures
      return t('admin.audit.sentence.authLoginFailedBurst', {
        count: typeof failures === 'number' ? failures : 0,
        label,
      })
    }
    case 'auth.login_blocked':
      return t('admin.audit.sentence.authLoginBlocked', { label })
    default:
      break
  }

  const dot = row.action.lastIndexOf('.')
  const entityType = dot > 0 ? row.action.slice(0, dot) : ''
  const verb = dot > 0 ? row.action.slice(dot + 1) : ''
  if (isAuditEntityType(entityType) && (verb === 'created' || verb === 'updated' || verb === 'deleted')) {
    const typeLabel = entityTypeLabel(t, entityType)
    if (verb === 'created') return t('admin.audit.sentence.created', { actor, entityType: typeLabel, label })
    if (verb === 'deleted') return t('admin.audit.sentence.deleted', { actor, entityType: typeLabel, label })

    const { simple, lists } = diffRows(row)
    if (simple.length === 1 && lists.length === 0) {
      const only = simple[0]!
      return t('admin.audit.sentence.updatedOne', {
        actor,
        entityType: typeLabel,
        label,
        field: fieldLabel(t, entityType, only.key),
        before: formatAuditValue(t, locale, only.key, only.before),
        after: formatAuditValue(t, locale, only.key, only.after),
      })
    }
    const fields = [...simple.map((r) => r.key), ...lists.map((l) => l.key)]
      .map((key) => fieldLabel(t, entityType, key))
      .join(', ')
    return t('admin.audit.sentence.updated', { actor, entityType: typeLabel, label, fields })
  }

  const action = actionLabel(t, row.action)
  return label
    ? t('admin.audit.sentence.fallbackWithLabel', { actor, action, label })
    : t('admin.audit.sentence.fallback', { actor, action })
}
