import { useTranslation } from 'react-i18next'
import { Chip, SidePanel } from '~/components/ui'
import { useIsClient } from '~/hooks/use-is-client'
import { formatDateTime, OUTLET_TIMEZONES, type LocaleId, type OutletTimezone } from '~/lib/kernel'
import type { AuditLogView } from '~/modules/audit/shared'
import {
  actionLabel,
  actorLabel,
  diffRows,
  entityTypeLabel,
  fieldLabel,
  formatAuditValue,
  type AuditListDiffView,
} from './audit-format'
import { describeAuditEntry } from './audit-sentence'
import { formatBrowserDateTime } from './audit-time'

export interface AuditDetailPanelProps {
  row: AuditLogView | null
  onClose: () => void
  canViewSensitive: boolean
}

function ContextItem({ label, value }: { label: string; value: string | null }) {
  if (!value) return null
  return (
    <div className="min-w-0">
      <dt className="text-caption text-ink-soft">{label}</dt>
      <dd className="break-words text-body-sm text-ink">{value}</dd>
    </div>
  )
}

export function AuditDetailPanel({ row, onClose, canViewSensitive }: AuditDetailPanelProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const isClient = useIsClient()

  const outletZone =
    row?.outletTimezone && (OUTLET_TIMEZONES as readonly string[]).includes(row.outletTimezone)
      ? (row.outletTimezone as OutletTimezone)
      : null

  const rows = row ? diffRows(row) : { simple: [], lists: [] }
  const entityType = row?.entityType ?? ''

  function renderMember(member: { [key: string]: unknown }) {
    return typeof member.label === 'string' ? member.label : JSON.stringify(member)
  }

  function renderList(key: string, diff: AuditListDiffView) {
    return (
      <div key={key} className="mt-3">
        <p className="text-label font-semibold text-ink">{fieldLabel(t, entityType, key)}</p>
        <ul className="mt-1 flex flex-col gap-1 text-body-sm text-ink">
          {diff.added.map((m, i) => (
            <li key={`a${i}`}>{`${t('admin.audit.panel.listAdded')}: ${renderMember(m)}`}</li>
          ))}
          {diff.removed.map((m, i) => (
            <li key={`r${i}`}>{`${t('admin.audit.panel.listRemoved')}: ${renderMember(m)}`}</li>
          ))}
          {diff.changed.map((c) => {
            const summary = Object.keys(c.after)
              .map(
                (k) =>
                  `${fieldLabel(t, entityType, k)}: ${formatAuditValue(t, locale, k, c.before[k])} → ${formatAuditValue(t, locale, k, c.after[k])}`,
              )
              .join(', ')
            return (
              <li key={`c${c.id}`}>
                {`${t('admin.audit.panel.listChanged')}: ${c.label} (${summary})`}
              </li>
            )
          })}
        </ul>
      </div>
    )
  }

  return (
    <SidePanel
      open={row !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('admin.audit.panel.title')}
      description={row ? describeAuditEntry(row, t, locale) : undefined}
    >
      {row ? (
        <div className="flex flex-col gap-6">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-body-sm text-ink-soft">{actionLabel(t, row.action)}</span>
            {row.risk === 'HIGH' ? (
              <Chip status="needs_attention" label={t('admin.audit.risk.high')} size="sm" />
            ) : null}
          </div>

          <section aria-labelledby="audit-panel-changes">
            <h3 id="audit-panel-changes" className="text-h3 font-semibold text-ink">
              {t('admin.audit.panel.sectionChanges')}
            </h3>
            {rows.simple.length === 0 && rows.lists.length === 0 ? (
              <p className="mt-2 text-body-sm text-ink-soft">{t('admin.audit.panel.noChanges')}</p>
            ) : (
              <>
                {rows.simple.length > 0 ? (
                  <table className="mt-2 w-full border-collapse text-left text-body-sm">
                    <thead>
                      <tr className="border-b border-line text-label-sm text-ink-soft">
                        <th scope="col" className="py-2 pr-3">
                          {t('admin.audit.panel.colField')}
                        </th>
                        <th scope="col" className="py-2 pr-3">
                          {t('admin.audit.panel.colBefore')}
                        </th>
                        <th scope="col" className="py-2">
                          {t('admin.audit.panel.colAfter')}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line-subtle">
                      {rows.simple.map((r) => (
                        <tr key={r.key}>
                          <td className="py-2 pr-3 align-top font-medium text-ink">
                            {fieldLabel(t, entityType, r.key)}
                          </td>
                          <td className="py-2 pr-3 align-top break-words text-ink-soft">
                            {formatAuditValue(t, locale, r.key, r.before)}
                          </td>
                          <td className="py-2 align-top break-words text-ink">
                            {formatAuditValue(t, locale, r.key, r.after)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
                {rows.lists.map((l) => renderList(l.key, l.diff))}
              </>
            )}
          </section>

          <section aria-labelledby="audit-panel-context">
            <h3 id="audit-panel-context" className="text-h3 font-semibold text-ink">
              {t('admin.audit.panel.sectionContext')}
            </h3>
            <dl className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <ContextItem label={t('admin.audit.panel.seq')} value={`#${row.chainSeq}`} />
              <ContextItem label={t('admin.audit.panel.actor')} value={actorLabel(t, row)} />
              <ContextItem label={t('admin.audit.panel.approver')} value={row.approverName} />
              <ContextItem label={t('admin.audit.panel.outlet')} value={row.outletName} />
              <ContextItem label={t('admin.audit.panel.device')} value={row.deviceId ? row.deviceId.slice(0, 8) : null} />
              <ContextItem
                label={t('admin.audit.panel.channel')}
                value={row.channel ? t(`admin.audit.channel.${row.channel}`, { defaultValue: row.channel }) : null}
              />
              <ContextItem label={t('admin.audit.panel.batch')} value={row.batchId ? row.batchId.slice(0, 8) : null} />
              <ContextItem
                label={t('admin.audit.panel.reason')}
                value={[row.reasonCode ? `[${row.reasonCode}]` : '', row.reasonText ?? ''].filter(Boolean).join(' ') || null}
              />
              <ContextItem
                label={t('admin.audit.panel.time')}
                value={isClient ? formatBrowserDateTime(row.occurredAt, locale) : null}
              />
              <ContextItem
                label={t('admin.audit.panel.outletTime')}
                value={outletZone ? formatDateTime(row.occurredAt, outletZone, locale) : null}
              />
              <ContextItem label={t('admin.audit.panel.businessDate')} value={row.businessDate} />
              <ContextItem label={entityTypeLabel(t, row.entityType)} value={row.entityId} />
            </dl>
          </section>

          {canViewSensitive ? (
            <section aria-labelledby="audit-panel-sensitive">
              <h3 id="audit-panel-sensitive" className="text-h3 font-semibold text-ink">
                {t('admin.audit.panel.sectionSensitive')}
              </h3>
              <dl className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <ContextItem label={t('admin.audit.panel.ip')} value={row.ipTrunc} />
                <ContextItem label={t('admin.audit.panel.browser')} value={row.uaFamily} />
              </dl>
              <p className="mt-3 text-label text-ink-soft">{t('admin.audit.panel.raw')}</p>
              <pre className="mt-1 max-h-72 overflow-auto rounded-control bg-surface-sunken p-3 font-mono text-caption text-ink">
                {JSON.stringify({ before: row.beforeData, after: row.afterData }, null, 2)}
              </pre>
            </section>
          ) : null}
        </div>
      ) : null}
    </SidePanel>
  )
}
