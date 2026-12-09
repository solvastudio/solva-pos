import { toMoney, type Money } from './money'
import { normalizeQty, parseQty, type Qty } from './qty'
import { OUTLET_TIMEZONES, parseIsoUtcMs, type IsoInstant, type OutletTimezone } from './time'

export type LocaleId = 'id-ID' | 'en-US'

const MINUS_SIGN = '\u2212'

function getLocaleSeparators(locale: LocaleId): { group: string; decimal: string } {
  const parts = new Intl.NumberFormat(locale).formatToParts(1111.1)
  let group = locale === 'id-ID' ? '.' : ','
  let decimal = locale === 'id-ID' ? ',' : '.'
  for (const part of parts) {
    if (part.type === 'group') group = part.value
    if (part.type === 'decimal') decimal = part.value
  }
  return { group, decimal }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function cleanLocalizedNumberString(raw: string, locale: LocaleId): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim().replace(/^Rp\s*/i, '').replace(/^IDR\s*/i, '')
  if (trimmed.length === 0) return null

  let sign = ''
  let body = trimmed
  if (body.startsWith(MINUS_SIGN) || body.startsWith('-')) {
    sign = '-'
    body = body.slice(1).trim()
  }
  if (body.length === 0) return null

  const { group, decimal } = getLocaleSeparators(locale)
  if (body.startsWith(group) || body.endsWith(group) || body.includes(group + group)) {
    return null
  }

  const withoutGroup = body.replace(new RegExp(escapeRegExp(group), 'g'), '')
  const canonical = withoutGroup.replace(new RegExp(escapeRegExp(decimal), 'g'), '.')
  return `${sign}${canonical}`
}

/** Format integer money into `"Rp112.476"` (`id-ID`) / `"Rp112,476"` (`en-US`); negative uses `−Rp...`. */
export function formatMoney(m: Money, locale: LocaleId): string {
  const formattedAbs = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })
    .format(Math.abs(m))
    .replace(/(?:Rp|IDR)[\s\u00a0]*/g, 'Rp')
  return m < 0 ? `${MINUS_SIGN}${formattedAbs}` : formattedAbs
}

/**
 * Formats integer money without currency symbol (`"112.476"` id-ID, `"112,476"` en-US),
 * using U+2212 on negative values — used on fixed-width thermal receipts (BR-PRN-007).
 */
export function formatNumberPlain(n: number, locale: LocaleId): string {
  const formattedAbs = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 0,
    useGrouping: true,
  }).format(Math.abs(n))
  return n < 0 ? `${MINUS_SIGN}${formattedAbs}` : formattedAbs
}

/** Parse localized money input into `Money`, or `null` if invalid or fractional. */
export function parseMoneyInput(s: string, locale: LocaleId): Money | null {
  const cleaned = cleanLocalizedNumberString(s, locale)
  if (!cleaned || !/^-?\d+$/.test(cleaned)) {
    return null
  }
  if ((cleaned.startsWith('-') ? cleaned.slice(1) : cleaned).length > 1 && cleaned.replace('-', '').startsWith('0')) {
    return null
  }
  const num = Number(cleaned)
  if (!Number.isSafeInteger(num)) {
    return null
  }
  try {
    return toMoney(num)
  } catch {
    return null
  }
}

export function formatQty(q: Qty, locale: LocaleId): string {
  const canonical = normalizeQty(q) as string
  const neg = canonical.startsWith('-')
  const unsigned = neg ? canonical.slice(1) : canonical
  const dotIdx = unsigned.indexOf('.')
  const intPart = dotIdx === -1 ? unsigned : unsigned.slice(0, dotIdx)
  const fracPart = dotIdx === -1 ? '' : unsigned.slice(dotIdx + 1)

  const intFormatted = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 0,
    useGrouping: true,
  }).format(Number(intPart))

  const { decimal } = getLocaleSeparators(locale)
  const prefix = neg ? MINUS_SIGN : ''
  return fracPart.length > 0 ? `${prefix}${intFormatted}${decimal}${fracPart}` : `${prefix}${intFormatted}`
}

export type QtyParseError = 'DOT_DECIMAL' | 'INVALID'

export type QtyParseResult = { readonly ok: true; readonly qty: Qty } | { readonly ok: false; readonly error: QtyParseError }

const QTY_LOCALE_PATTERN: Record<LocaleId, RegExp> = {
  // id-ID: dot groups thousands in blocks of three, comma is the decimal separator.
  'id-ID': /^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/,
  // en-US: comma groups thousands, dot is the decimal separator.
  'en-US': /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/,
}

function strictQtyBody(body: string, locale: LocaleId): Qty | null {
  if (!QTY_LOCALE_PATTERN[locale].test(body)) return null
  const canonical = locale === 'id-ID' ? body.replace(/\./g, '').replace(',', '.') : body.replace(/,/g, '')
  try {
    return parseQty(canonical)
  } catch {
    return null
  }
}

/**
 * Strict locale-aware quantity parsing (BR-I18N-006, V-72). `DOT_DECIMAL` means the user typed the
 * other locale's decimal separator (e.g. `1.5` in id-ID, `1,5` in en-US).
 */
export function parseQtyLocale(text: string, locale: LocaleId): QtyParseResult {
  let body = text.trim()
  let sign = ''
  if (body.startsWith('-') || body.startsWith(MINUS_SIGN)) {
    sign = '-'
    body = body.slice(1).trim()
  }
  if (body.length === 0) return { ok: false, error: 'INVALID' }
  const qty = strictQtyBody(body, locale)
  if (qty !== null) return { ok: true, qty: sign ? parseQty(`-${qty}`) : qty }
  const [wrong, right] = locale === 'id-ID' ? ['.', ','] : [',', '.']
  const single = body.split(wrong).length === 2 && !body.includes(right)
  if (single && strictQtyBody(body.replace(wrong, right), locale) !== null) return { ok: false, error: 'DOT_DECIMAL' }
  return { ok: false, error: 'INVALID' }
}

const YMD_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

/** Formats a calendar date `YYYY-MM-DD` as `dd/mm/yyyy` (id-ID) or `mm/dd/yyyy` (en-US); no time zone math. */
export function formatBusinessDate(ymd: string, locale: LocaleId): string {
  const m = YMD_PATTERN.exec(ymd)
  if (!m) throw new RangeError(`Invalid calendar date: "${ymd}"`)
  const [, y, mo, d] = m
  return locale === 'en-US' ? `${mo}/${d}/${y}` : `${d}/${mo}/${y}`
}

/**
 * Parses a typed date in the UI locale order (id-ID d/m/yyyy, en-US m/d/yyyy; `/`, `-` or `.` separators)
 * into `YYYY-MM-DD`. Returns null when the text is not a real calendar date.
 */
export function parseDateInput(text: string, locale: LocaleId): string | null {
  const m = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\s*$/.exec(text)
  if (!m) return null
  const a = Number(m[1])
  const b = Number(m[2])
  const year = Number(m[3])
  const [day, month] = locale === 'en-US' ? [b, a] : [a, b]
  if (month < 1 || month > 12 || day < 1) return null
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  if (day > daysInMonth) return null
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** Formats a canonical quantity string from the server for display; returns the input unchanged when it is not a quantity. */
export function formatQtyText(text: string, locale: LocaleId): string {
  try {
    return formatQty(parseQty(text), locale)
  } catch {
    return text
  }
}

export function formatPercent(p: string, locale: LocaleId): string {
  const q = parseQty(p)
  return `${formatQty(q, locale)}%`
}

export function formatDateTime(iso: IsoInstant, tz: OutletTimezone, locale: LocaleId): string {
  if (!OUTLET_TIMEZONES.includes(tz)) {
    throw new RangeError(`Invalid outlet timezone: "${String(tz)}"`)
  }
  // PostgreSQL timestamptz strings may arrive as "YYYY-MM-DD HH:MM:SS(.ms)+00".
  const normalizedIso =
    typeof iso === 'string'
      ? iso.trim().replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}(?:\.\d+)?)\+00(?::00)?$/, '$1T$2Z')
      : iso
  const ms = parseIsoUtcMs(normalizedIso)
  const d = new Date(ms)

  const dateStr = new Intl.DateTimeFormat(locale, {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)

  const timeStr =
    locale === 'id-ID'
      ? new Intl.DateTimeFormat('id-ID', {
          timeZone: tz,
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).format(d)
      : new Intl.DateTimeFormat('en-US', {
          timeZone: tz,
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
        })
          .format(d)
          .replace(/[\u00a0\u202f]/g, ' ')

  return `${dateStr} ${timeStr}`
}
