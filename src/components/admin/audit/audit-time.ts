import type { LocaleId } from '~/lib/kernel'

/**
 * Formats a UTC instant in the BROWSER time zone with the zone abbreviation (DESIGN §6.3 exception
 * for the audit screen). `timeZone` exists only so tests are deterministic.
 */
export function formatBrowserDateTime(iso: string, locale: LocaleId, timeZone?: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: locale === 'id-ID' ? 'h23' : 'h12',
    timeZoneName: 'short',
  }).format(d)
}

function parseDay(day: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

/** Start of a local calendar day (`YYYY-MM-DD`, browser zone) as a UTC ISO instant. */
export function localDayStartIso(day: string): string | null {
  const p = parseDay(day)
  return p ? new Date(p[0], p[1] - 1, p[2], 0, 0, 0, 0).toISOString() : null
}

/** End of a local calendar day (`YYYY-MM-DD`, browser zone) as a UTC ISO instant. */
export function localDayEndIso(day: string): string | null {
  const p = parseDay(day)
  return p ? new Date(p[0], p[1] - 1, p[2], 23, 59, 59, 999).toISOString() : null
}

export const MAX_EXPORT_DAYS = 90

/** True when both days are set, ordered, and span at most `MAX_EXPORT_DAYS` days (inclusive). */
export function isExportRangeValid(from: string, to: string): boolean {
  const start = localDayStartIso(from)
  const end = localDayEndIso(to)
  if (!start || !end) return false
  const span = Date.parse(end) - Date.parse(start)
  return span >= 0 && span <= MAX_EXPORT_DAYS * 86_400_000
}
