import { useTranslation } from 'react-i18next'
import { TenantLink } from '~/components/layout/TenantLink'
import { Chip, type DataTableColumn } from '~/components/ui'
import { formatMoney, formatQtyText, toMoney } from '~/lib/kernel'
import type {
  OpsAttentionRow,
  OpsFlagLineRow,
  OpsFnbOnRetailRow,
  OpsGapInvoiceRow,
  OpsInactiveShiftRow,
  OpsItemUnavailableRow,
  OpsNomorKonflikRow,
  OpsVoidDenganReturRow,
  OpsOpenPriceRow,
  OpsSelisihHitungRow,
  OpsStaleHargaRow,
} from '~/modules/reporting/shared'

/** Column definitions of every table in the operations report; `locale` formats money. */
export function useOpsReportColumns(locale: 'en-US' | 'id-ID') {
  const { t } = useTranslation()

  const staleColumns: readonly DataTableColumn<OpsStaleHargaRow>[] = [
    { id: 'date', header: t('admin.report.ops.colDate'), cell: (r) => r.businessDate },
    { id: 'outlet', header: t('admin.report.ops.colOutlet'), cell: (r) => r.outletCode },
    {
      id: 'invoice',
      header: t('admin.report.ops.colInvoice'),
      cell: (r) => <span className="font-mono">{r.invoiceNo}</span>,
    },
    {
      id: 'item',
      header: t('admin.report.ops.colItem'),
      cell: (r) => `${r.skuCode} — ${r.itemName}`,
    },
    { id: 'qty', header: t('admin.report.ops.colQty'), align: 'right', cell: (r) => formatQtyText(r.qty, locale) },
    {
      id: 'unitPrice',
      header: t('admin.report.ops.colUnitPrice'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">
          {formatMoney(toMoney(r.unitPrice), locale)}
        </span>
      ),
    },
    {
      id: 'diff',
      header: t('admin.report.ops.colDiff'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">
          {formatMoney(toMoney(r.diffAmount), locale)}
        </span>
      ),
    },
    {
      id: 'phone',
      header: t('admin.report.ops.colPhone'),
      cell: (r) => <span className="font-mono">{r.customerPhone ?? t('common.dash')}</span>,
    },
  ]

  const flagLineColumns: readonly DataTableColumn<OpsFlagLineRow>[] = [
    { id: 'date', header: t('admin.report.ops.colDate'), cell: (r) => r.businessDate },
    { id: 'outlet', header: t('admin.report.ops.colOutlet'), cell: (r) => r.outletCode },
    {
      id: 'flag',
      header: t('admin.report.ops.colFlag'),
      cell: (r) => <Chip status="flag_warning" label={r.flagCode} size="sm" />,
    },
    {
      id: 'invoice',
      header: t('admin.report.ops.colInvoice'),
      cell: (r) => <span className="font-mono">{r.invoiceNo}</span>,
    },
    {
      id: 'item',
      header: t('admin.report.ops.colItem'),
      cell: (r) =>
        r.skuCode && r.itemName ? `${r.skuCode} — ${r.itemName}` : t('common.dash'),
    },
    {
      id: 'phone',
      header: t('admin.report.ops.colPhone'),
      cell: (r) => <span className="font-mono">{r.customerPhone ?? t('common.dash')}</span>,
    },
  ]

  const selisihColumns: readonly DataTableColumn<OpsSelisihHitungRow>[] = [
    { id: 'date', header: t('admin.report.ops.colDate'), cell: (r) => r.businessDate },
    { id: 'outlet', header: t('admin.report.ops.colOutlet'), cell: (r) => r.outletCode },
    {
      id: 'invoice',
      header: t('admin.report.ops.colInvoice'),
      cell: (r) => <span className="font-mono">{r.invoiceNo}</span>,
    },
    {
      id: 'diff',
      header: t('admin.report.ops.colDiff'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">
          {formatMoney(toMoney(r.diffAmount), locale)}
        </span>
      ),
    },
    {
      id: 'detail',
      header: t('admin.report.ops.colDetail'),
      cell: (r) => (
        <span className="font-mono text-caption">
          {`${r.clientTotal ?? '-'} vs ${r.serverTotal ?? '-'}`}
        </span>
      ),
    },
    {
      id: 'phone',
      header: t('admin.report.ops.colPhone'),
      cell: (r) => <span className="font-mono">{r.customerPhone ?? t('common.dash')}</span>,
    },
  ]

  const konflikColumns: readonly DataTableColumn<OpsNomorKonflikRow>[] = [
    { id: 'date', header: t('admin.report.ops.colDate'), cell: (r) => r.businessDate },
    { id: 'outlet', header: t('admin.report.ops.colOutlet'), cell: (r) => r.outletCode },
    {
      id: 'invoice',
      header: t('admin.report.ops.colInvoice'),
      cell: (r) => <span className="font-mono">{r.documentNo}</span>,
    },
    {
      id: 'detail',
      header: t('admin.report.ops.colDetail'),
      cell: (r) => <span className="font-mono">{r.originalNo ?? t('common.dash')}</span>,
    },
    {
      id: 'phone',
      header: t('admin.report.ops.colPhone'),
      cell: (r) => <span className="font-mono">{r.customerPhone ?? t('common.dash')}</span>,
    },
  ]

  const voidReturColumns: readonly DataTableColumn<OpsVoidDenganReturRow>[] = [
    { id: 'date', header: t('admin.report.ops.colDate'), cell: (r) => r.businessDate },
    { id: 'outlet', header: t('admin.report.ops.colOutlet'), cell: (r) => r.outletCode },
    {
      id: 'invoice',
      header: t('admin.report.ops.colInvoice'),
      cell: (r) => <span className="font-mono">{r.invoiceNo}</span>,
    },
    {
      id: 'total',
      header: t('admin.report.ops.colTotal'),
      cell: (r) => <span className="font-mono">{formatMoney(toMoney(r.totalDue), locale)}</span>,
    },
    {
      id: 'phone',
      header: t('admin.report.ops.colPhone'),
      cell: (r) => <span className="font-mono">{r.customerPhone ?? t('common.dash')}</span>,
    },
  ]

  const gapColumns: readonly DataTableColumn<OpsGapInvoiceRow>[] = [
    { id: 'outlet', header: t('admin.report.ops.colOutlet'), cell: (r) => r.outletCode },
    {
      id: 'register',
      header: t('admin.attention.gaps.colRegister'),
      cell: (r) => <span className="font-mono">{r.registerCode}</span>,
    },
    { id: 'docType', header: t('admin.attention.gaps.colDocType'), cell: (r) => r.docType },
    { id: 'period', header: t('admin.attention.gaps.colPeriod'), cell: (r) => r.period },
    {
      id: 'range',
      header: t('admin.attention.gaps.colRange'),
      cell: (r) => <span className="font-mono">{`#${r.seqFrom} – #${r.seqTo}`}</span>,
    },
    {
      id: 'reason',
      header: t('admin.attention.gaps.colReason'),
      cell: (r) => r.reasonText ?? t('common.dash'),
    },
  ]

  const attentionColumns: readonly DataTableColumn<OpsAttentionRow>[] = [
    { id: 'outlet', header: t('admin.report.ops.colOutlet'), cell: (r) => r.outletCode },
    {
      id: 'invoice',
      header: t('admin.report.ops.colInvoice'),
      cell: (r) => (
        <TenantLink
          to="/$tenant/admin/attention"
          className="font-mono text-ink-brand hover:underline"
        >
          {r.invoiceNo ?? r.commandId.slice(0, 8)}
        </TenantLink>
      ),
    },
    {
      id: 'flag',
      header: t('admin.report.ops.colFlag'),
      cell: (r) => <span className="font-mono">{`${r.reasonClass}: ${r.reasonCode}`}</span>,
    },
    {
      id: 'amount',
      header: t('admin.report.sales.colAmount'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">
          {r.totalDue !== null ? formatMoney(toMoney(r.totalDue), locale) : t('common.dash')}
        </span>
      ),
    },
  ]

  const unavailableColumns: readonly DataTableColumn<OpsItemUnavailableRow>[] = [
    { id: 'date', header: t('admin.report.ops.colDate'), cell: (r) => r.businessDate },
    { id: 'outlet', header: t('admin.report.ops.colOutlet'), cell: (r) => r.outletCode },
    {
      id: 'invoice',
      header: t('admin.report.ops.colInvoice'),
      cell: (r) => <span className="font-mono">{r.invoiceNo}</span>,
    },
    {
      id: 'item',
      header: t('admin.report.ops.colItem'),
      cell: (r) => `${r.skuCode} — ${r.itemName}`,
    },
    { id: 'qty', header: t('admin.report.ops.colQty'), align: 'right', cell: (r) => formatQtyText(r.qty, locale) },
    {
      id: 'gross',
      header: t('admin.report.ops.colLineGross'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">
          {formatMoney(toMoney(r.lineGross), locale)}
        </span>
      ),
    },
    {
      id: 'phone',
      header: t('admin.report.ops.colPhone'),
      cell: (r) => <span className="font-mono">{r.customerPhone ?? t('common.dash')}</span>,
    },
  ]

  const noRecipeColumns: readonly DataTableColumn<OpsItemUnavailableRow>[] = [
    { id: 'date', header: t('admin.report.ops.colDate'), cell: (r) => r.businessDate },
    { id: 'outlet', header: t('admin.report.ops.colOutlet'), cell: (r) => r.outletCode },
    {
      id: 'invoice',
      header: t('admin.report.ops.colInvoice'),
      cell: (r) => <span className="font-mono">{r.invoiceNo}</span>,
    },
    { id: 'menu', header: t('admin.report.ops.colMenu'), cell: (r) => `${r.skuCode} — ${r.itemName}` },
    { id: 'qty', header: t('admin.report.ops.colQty'), align: 'right', cell: (r) => formatQtyText(r.qty, locale) },
  ]

  const fnbOnRetailColumns: readonly DataTableColumn<OpsFnbOnRetailRow>[] = [
    { id: 'date', header: t('admin.report.ops.colDate'), cell: (r) => r.businessDate },
    { id: 'outlet', header: t('admin.report.ops.colOutlet'), cell: (r) => r.outletCode },
    {
      id: 'table',
      header: t('admin.report.ops.colTable'),
      cell: (r) => <span className="font-mono">{r.tableCode ?? t('common.dash')}</span>,
    },
    {
      id: 'billRef',
      header: t('admin.report.ops.colBillRef'),
      cell: (r) => <span className="font-mono">{r.billRef ?? r.billId.slice(0, 8)}</span>,
    },
    {
      id: 'device',
      header: t('admin.report.ops.colDevice'),
      cell: (r) => r.leaseDeviceName ?? t('common.dash'),
    },
  ]

  const inactiveShiftColumns: readonly DataTableColumn<OpsInactiveShiftRow>[] = [
    { id: 'date', header: t('admin.report.ops.colDate'), cell: (r) => r.businessDate },
    { id: 'outlet', header: t('admin.report.ops.colOutlet'), cell: (r) => r.outletCode },
    {
      id: 'register',
      header: t('admin.report.ops.colRegister'),
      cell: (r) => <span className="font-mono">{r.registerCode ?? t('common.dash')}</span>,
    },
    { id: 'cashier', header: t('admin.report.ops.colCashier'), cell: (r) => r.cashierName },
    {
      id: 'openingCash',
      header: t('admin.report.ops.colOpeningCash'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">
          {formatMoney(toMoney(r.openingCash), locale)}
        </span>
      ),
    },
    {
      id: 'reason',
      header: t('admin.report.ops.colReason'),
      cell: (r) =>
        [
          r.outletInactive ? t('admin.report.ops.reasonOutletInactive') : null,
          r.registerInactive ? t('admin.report.ops.reasonRegisterInactive') : null,
        ]
          .filter(Boolean)
          .join(', '),
    },
  ]

  const openPriceColumns: readonly DataTableColumn<OpsOpenPriceRow>[] = [
    { id: 'date', header: t('admin.report.ops.colDate'), cell: (r) => r.businessDate },
    { id: 'outlet', header: t('admin.report.ops.colOutlet'), cell: (r) => r.outletCode },
    {
      id: 'invoice',
      header: t('admin.report.ops.colInvoice'),
      cell: (r) => <span className="font-mono">{r.invoiceNo}</span>,
    },
    {
      id: 'item',
      header: t('admin.report.ops.colItem'),
      cell: (r) => `${r.skuCode} — ${r.itemName}`,
    },
    { id: 'qty', header: t('admin.report.ops.colQty'), align: 'right', cell: (r) => formatQtyText(r.qty, locale) },
    {
      id: 'unitPrice',
      header: t('admin.report.ops.colUnitPrice'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <span className="font-mono tabular-nums">
          {formatMoney(toMoney(r.unitPrice), locale)}
        </span>
      ),
    },
    { id: 'cashier', header: t('admin.report.ops.colCashier'), cell: (r) => r.cashierName },
    {
      id: 'phone',
      header: t('admin.report.ops.colPhone'),
      cell: (r) => <span className="font-mono">{r.customerPhone ?? t('common.dash')}</span>,
    },
  ]

  return {
    staleColumns,
    flagLineColumns,
    selisihColumns,
    konflikColumns,
    voidReturColumns,
    gapColumns,
    attentionColumns,
    unavailableColumns,
    noRecipeColumns,
    fnbOnRetailColumns,
    inactiveShiftColumns,
    openPriceColumns,
  }
}
