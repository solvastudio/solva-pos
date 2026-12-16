import { i18next } from '~/i18n'
import {
  formatNumberPlain,
  formatQty,
  parseQty,
  toMoney,
  type LocaleId,
  type OutletTimezone,
} from '~/lib/kernel'
import { calcLineGross, type SaleConfigSnapshot } from '~/lib/sales-calc'
import type { OutletReceiptSettingRecord, OutletRecord } from '~/pos/db/types'
import type { BillTaxLookup } from '../domain/bill-tax'
import { dualTaxDisplayRows, formatTaxRate } from '../domain/tax-rows'
import type { BillDiscountFields, BillItemTotalFields, BillTotalsView } from '../domain/bill-totals'
import type { ReceiptDoc, ReceiptNode } from './receipt-doc'
import { serviceChargeLabel, taxFootnoteNodes } from './receipt-tax'

export interface PrebillItemInput extends BillItemTotalFields {
  readonly item_name: string
  readonly modifiers?: readonly { name: string; price_delta: number; qty: number }[]
}

export interface BuildPrebillDocInput {
  readonly billRef: string
  readonly tableName: string
  readonly occurredAt: string
  readonly staffName: string
  readonly customerName?: string | null
  readonly items: readonly PrebillItemInput[]
  readonly bill: BillDiscountFields
  readonly totals: BillTotalsView
  readonly priceTaxMode: 'INCLUSIVE' | 'EXCLUSIVE'
  readonly taxProfile: SaleConfigSnapshot['taxProfile']
  readonly taxRate: string
  readonly serviceChargeRate?: string
  readonly ppnRate?: string
  readonly pb1Rate?: string
  readonly taxLookup?: BillTaxLookup
  readonly outlet: Pick<OutletRecord, 'name' | 'address' | 'phone' | 'timezone'>
  readonly billTimezone?: string
  readonly receiptSetting: Pick<OutletReceiptSettingRecord, 'header_text' | 'footer_text' | 'logo_sha256'> | null
  readonly locale?: LocaleId
}

function formatPrebillTime(iso: string, tz: OutletTimezone): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(new Date(iso))
    .replace(',', '')
}

/**
 * Builds a pre-bill `ReceiptDoc` (CMP-27, FR-FNB-010) strictly WITHOUT any `invoice_no`.
 */
export function buildPrebillDoc(input: BuildPrebillDocInput): ReceiptDoc {
  const locale: LocaleId = input.locale ?? 'id-ID'
  const t = i18next.getFixedT(locale)
  const tz = (input.billTimezone || input.outlet.timezone || 'Asia/Jakarta') as OutletTimezone
  const nodes: ReceiptNode[] = []

  nodes.push({ t: 'text', text: t('receipt.prebillBadge'), align: 'center', bold: true })

  if (input.receiptSetting?.logo_sha256) {
    nodes.push({ t: 'image', ref: 'logo' })
  }
  const rawHeader = input.receiptSetting?.header_text?.trim()
  if (rawHeader) {
    for (const line of rawHeader.split('\n')) {
      const clean = line.trim()
      if (clean) nodes.push({ t: 'text', text: clean, align: 'center' })
    }
  } else {
    nodes.push({ t: 'text', text: input.outlet.name, align: 'center', bold: true })
    if (input.outlet.address) nodes.push({ t: 'text', text: input.outlet.address, align: 'center' })
    if (input.outlet.phone) nodes.push({ t: 'text', text: input.outlet.phone, align: 'center' })
  }

  nodes.push({ t: 'sep' })
  nodes.push({ t: 'text', text: t('pos.prebill.billRefLine', { ref: input.billRef }), align: 'left' })
  nodes.push({ t: 'text', text: t('pos.prebill.tableLine', { table: input.tableName }), align: 'left' })
  nodes.push({ t: 'text', text: t('receipt.dateLabel', { date: formatPrebillTime(input.occurredAt, tz) }), align: 'left' })
  nodes.push({ t: 'text', text: t('pos.prebill.staffLine', { staff: input.staffName }), align: 'left' })
  if (input.customerName) {
    nodes.push({ t: 'text', text: t('receipt.customer', { name: input.customerName }), align: 'left' })
  }
  nodes.push({ t: 'sep' })

  let hasPpnItem = false
  const activeItems = input.items.filter((i) => i.status === 'ACTIVE')
  activeItems.forEach((item, idx) => {
    const lineCalc = input.totals.calc.lines[idx]
    const gross = lineCalc?.lineGross ?? calcLineGross(toMoney(item.unit_price), parseQty(item.qty))
    const isPpnItem = input.taxProfile === 'PPN_PB1' && input.taxLookup?.(item.product_id) === 'PPN'
    hasPpnItem ||= isPpnItem
    nodes.push({
      t: 'text',
      text: isPpnItem ? `${item.item_name} ${t('receipt.ppnMark')}` : item.item_name,
      align: 'left',
    })
    const qtyText = formatQty(parseQty(item.qty), locale)
    nodes.push({
      t: 'row',
      left: ` ${qtyText} x ${formatNumberPlain(item.unit_price, locale)}`,
      right: formatNumberPlain(gross, locale),
    })
    for (const m of item.modifiers ?? []) {
      const modPrefix = m.qty > 1 ? ` + ${m.qty}x ${m.name}` : ` + ${m.name}`
      nodes.push({ t: 'text', text: modPrefix, align: 'left' })
    }
    if (lineCalc && lineCalc.lineDiscount > 0) {
      nodes.push({
        t: 'row',
        left: ` ${t('receipt.lineDiscount', { label: item.discount_type === 'PERCENT' && item.discount_pct ? `${item.discount_pct}%` : '' }).trimEnd()}`,
        right: formatNumberPlain(-lineCalc.lineDiscount, locale),
      })
    }
  })

  nodes.push({ t: 'sep' })
  const subtotal = input.totals.calc.netSubtotal + input.totals.calc.billDiscountTotal
  nodes.push({ t: 'row', left: t('receipt.subtotal'), right: formatNumberPlain(subtotal, locale) })

  if (input.totals.calc.billDiscountTotal > 0) {
    nodes.push({ t: 'row', left: t('receipt.billDiscount'), right: formatNumberPlain(-input.totals.calc.billDiscountTotal, locale) })
  }
  if (input.totals.calc.serviceCharge > 0) {
    nodes.push({ t: 'row', left: serviceChargeLabel(t, input.serviceChargeRate), right: formatNumberPlain(input.totals.calc.serviceCharge, locale) })
  }
  const inclusive = input.priceTaxMode === 'INCLUSIVE'
  const taxRows: { label: string; amount: number }[] = []
  if (input.taxProfile === 'PPN_PB1') {
    for (const r of dualTaxDisplayRows(input, input.totals.calc)) {
      const label = t('receipt.taxLine', { profile: r.code, rate: formatTaxRate(r.rate) })
      taxRows.push({ label, amount: r.amount })
    }
  } else if (
    input.taxProfile !== 'NONE' &&
    (input.totals.calc.taxAmount > 0 || (!inclusive && Number(input.taxRate) > 0))
  ) {
    const label = t('receipt.taxLine', { profile: input.taxProfile, rate: formatTaxRate(input.taxRate) })
    taxRows.push({ label, amount: input.totals.calc.taxAmount })
  }
  if (!inclusive) {
    for (const r of taxRows) {
      nodes.push({ t: 'row', left: r.label, right: formatNumberPlain(r.amount, locale) })
    }
  }
  // No rounding row: it applies to cash only (BR-TAX-009) and the payment method is not known yet.
  nodes.push({ t: 'row', left: t('receipt.total'), right: formatNumberPlain(input.totals.calc.grandTotal, locale), bold: true })
  nodes.push(...taxFootnoteNodes(t, locale, inclusive ? taxRows : [], hasPpnItem))
  nodes.push({ t: 'sep' })
  nodes.push({ t: 'text', text: t('pos.prebill.notOfficialReceipt'), align: 'center' })
  nodes.push({ t: 'feed', lines: 3 })
  nodes.push({ t: 'cut' })
  return nodes
}
