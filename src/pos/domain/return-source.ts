import type { ReturnDisposition } from '~/lib/contracts'
import type { InvoiceLookupResponse } from '~/lib/contracts/invoice-lookup'
import { normalizeQty, type CashRoundingUnit } from '~/lib/kernel'
import type { SaleLineRecord, SalePaymentRecord, SaleRecord } from '~/pos/db/types'
import { computeRemainingReturnQty } from './return-eligibility'

/** Default return disposition from the sale line's product type snapshot (BR-RTR-008, BR-CAT-044). */
export function defaultDispositionFor(productType: string | null | undefined): ReturnDisposition {
  return productType === 'MENU_FNB' ? 'BUANG' : 'KEMBALI_STOK'
}

export interface NormalizedLine {
  saleLineId: string
  itemName: string
  uomCode: string
  soldQty: string
  returnedQty: string
  remainingQty: string
  returnedNet: number
  returnedSc: number
  returnedTax: number
  originalNet: number
  serviceAlloc: number
  taxAlloc: number
  defaultDisposition: ReturnDisposition
}

export interface NormalizedSource {
  sourceKind: 'LOCAL' | 'REMOTE'
  localSaleId?: string
  remoteInvoice?: InvoiceLookupResponse
  invoiceNo: string
  status: 'PAID' | 'VOID'
  businessDate: string
  cashRoundingUnit: CashRoundingUnit
  priceTaxMode: 'INCLUSIVE' | 'EXCLUSIVE'
  originalNonCashMethod: { id: string; code: string; name: string } | null
  lines: NormalizedLine[]
}

export type ReturnedSums = ReadonlyMap<
  string,
  { qty: string; net: number; sc: number; tax: number }
>

/** Maps a locally stored sale plus its prior local returns to the form's source shape. */
export function normalizeLocalSale(
  details: {
    sale: SaleRecord
    lines: readonly SaleLineRecord[]
    payments: readonly SalePaymentRecord[]
  },
  priorMap: ReturnedSums,
  fallbackTypeBySku?: ReadonlyMap<string, string>,
): NormalizedSource {
  const nonCash = details.payments.find((p) => p.method_kind === 'NON_CASH') ?? null
  const lines: NormalizedLine[] = details.lines.map((l) => {
    const prior = priorMap.get(l.id) ?? { qty: '0', net: 0, sc: 0, tax: 0 }
    return {
      saleLineId: l.id,
      itemName: l.item_name,
      uomCode: l.uom_code,
      soldQty: l.qty,
      returnedQty: prior.qty,
      remainingQty: normalizeQty(computeRemainingReturnQty(l.qty, prior.qty)),
      returnedNet: prior.net,
      returnedSc: prior.sc,
      returnedTax: prior.tax,
      originalNet: l.line_net - l.bill_discount_alloc,
      serviceAlloc: l.service_alloc,
      taxAlloc: l.tax_alloc,
      defaultDisposition: defaultDispositionFor(
        l.product_type ?? (l.sku_id ? fallbackTypeBySku?.get(l.sku_id) : undefined),
      ),
    }
  })
  return {
    sourceKind: 'LOCAL',
    localSaleId: details.sale.id,
    invoiceNo: details.sale.invoice_no,
    status: details.sale.status,
    businessDate: details.sale.business_date,
    cashRoundingUnit: details.sale.cash_rounding_unit as CashRoundingUnit,
    priceTaxMode: details.sale.price_tax_mode,
    originalNonCashMethod: nonCash
      ? { id: nonCash.method_id, code: nonCash.method_code, name: nonCash.method_name }
      : null,
    lines,
  }
}

/** Maps a remotely looked-up invoice to the form's source shape. */
export function normalizeRemoteInvoice(inv: InvoiceLookupResponse): NormalizedSource {
  const nonCash = inv.sale.payments.find((p) => p.method_kind === 'NON_CASH') ?? null
  const lines: NormalizedLine[] = inv.lines.map((l) => ({
    saleLineId: l.id,
    itemName: l.item_name,
    uomCode: l.uom_code,
    soldQty: l.qty,
    returnedQty: l.returned_so_far.qty,
    remainingQty: normalizeQty(computeRemainingReturnQty(l.qty, l.returned_so_far.qty)),
    returnedNet: l.returned_so_far.net,
    returnedSc: l.returned_so_far.sc,
    returnedTax: l.returned_so_far.tax,
    originalNet: l.line_net - l.bill_discount_alloc,
    serviceAlloc: l.service_alloc,
    taxAlloc: l.tax_alloc,
    defaultDisposition: l.disposition_default,
  }))
  return {
    sourceKind: 'REMOTE',
    remoteInvoice: inv,
    invoiceNo: inv.sale.invoice_no,
    status: inv.sale.status,
    businessDate: inv.sale.business_date,
    cashRoundingUnit: inv.sale.cash_rounding_unit as CashRoundingUnit,
    priceTaxMode: inv.sale.price_tax_mode,
    originalNonCashMethod: nonCash
      ? { id: nonCash.method_id, code: nonCash.method_code, name: nonCash.method_name }
      : null,
    lines,
  }
}
