import '@tanstack/react-start/server-only'

export interface GrLineInput {
  readonly skuId: string
  readonly uomId: string
  readonly qty: string
  readonly qtyBonus?: string | null
  readonly unitCost?: number | null
  readonly lineValue?: number | null
  readonly discountType?: 'PERCENT' | 'NOMINAL' | null
  readonly discountPct?: string | null
  readonly discountInput?: number | null
  readonly taxable?: boolean | null
  readonly manualDocDiscountAlloc?: number | null
  readonly manualChargeAlloc?: number | null
}

export interface GrChargeInput {
  readonly label: string
  readonly amount: number
}

export interface GrDraftInput {
  readonly id?: string
  readonly outletId: string
  readonly supplierId: string
  readonly supplierRef?: string | null
  readonly noInvoiceReason?: string | null
  readonly supplierInvoiceDate?: string | null
  readonly note?: string | null
  readonly docDiscountType?: 'PERCENT' | 'NOMINAL' | null
  readonly docDiscountPct?: string | null
  readonly docDiscountInput?: number | null
  readonly charges?: readonly GrChargeInput[]
  readonly ppnAmount?: number
  readonly pricesIncludePpn?: boolean
  readonly allocMode?: 'AUTO' | 'MANUAL'
  readonly lines: readonly GrLineInput[]
}

/** Non-blocking notice returned by `saveGrDraft` (DESIGN §6.5 `admin.stock.warn.*`). */
export interface GrWarning {
  readonly key: string
  readonly params: Readonly<Record<string, string>>
}

export interface GrSaveResult {
  readonly id: string
  readonly docNo: string
  readonly warnings: readonly GrWarning[]
}

export interface GrPostResult {
  readonly id: string
  readonly docNo: string
  /** `null` when the actor lacks `inventory.view_cost` (BR-AUT-016 item 10). */
  readonly totalValue: number | null
  readonly invoiceTotal: number
  readonly applied: boolean
}

export interface GrDetailLine {
  readonly id: string
  readonly lineNo: number
  readonly skuId: string
  /** Current catalog labels, read regardless of SKU status so old documents stay readable. */
  readonly skuCode: string
  readonly productName: string
  readonly uomId: string
  readonly uomCode: string
  readonly qty: string
  readonly qtyBonus: string
  readonly conversionFactor: string
  readonly qtyBase: string
  readonly qtyBonusBase: string
  readonly unitCost: number | null
  /** Typed gross value (NULL when a unit cost was typed); includes PPN when `pricesIncludePpn`. */
  readonly lineValueInput: number | null
  readonly lineValue: number
  readonly discountType: 'PERCENT' | 'NOMINAL' | null
  readonly discountPct: string | null
  readonly discountInput: number | null
  readonly lineDiscount: number
  readonly lineNet: number
  readonly taxable: boolean
  /** Typed (manual) or computed allocations; visible when MANUAL mode so the form can edit them. */
  readonly docDiscountAllocInput: number | null
  readonly docDiscountAlloc: number | null
  readonly chargeAlloc: number | null
  readonly ppnAlloc: number | null
  readonly costValue: number | null
}

export interface GrDetail {
  readonly id: string
  readonly docNo: string
  readonly kind: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly cancelReason: string | null
  readonly outletId: string
  readonly businessDate: string
  readonly supplierId: string
  readonly supplierRef: string | null
  readonly noInvoiceReason: string | null
  readonly supplierInvoiceDate: string | null
  readonly note: string | null
  readonly isPkp: boolean | null
  readonly supplierIsPkp: boolean | null
  readonly pricesIncludePpn: boolean
  readonly docDiscountType: 'PERCENT' | 'NOMINAL' | null
  readonly docDiscountPct: string | null
  readonly docDiscountInput: number | null
  readonly docDiscountAmount: number
  readonly grossTotal: number
  readonly lineDiscountTotal: number
  readonly chargesTotal: number
  readonly ppnAmount: number
  readonly invoiceTotal: number
  readonly allocMode: 'AUTO' | 'MANUAL'
  readonly totalValue: number | null
  readonly charges: ReadonlyArray<{ readonly lineNo: number; readonly label: string; readonly amount: number }>
  readonly lines: readonly GrDetailLine[]
}

export interface GrListRow {
  readonly id: string
  readonly docNo: string
  readonly kind: string
  readonly status: string
  readonly outletId: string
  readonly businessDate: string
  readonly supplierId: string
  readonly supplierRef: string | null
  readonly noInvoiceReason: string | null
  readonly invoiceTotal: number
  readonly totalValue: number | null
}

export interface GrHeaderCorrectionInput {
  readonly id: string
  readonly supplierId: string
  readonly supplierRef?: string | null
  readonly noInvoiceReason?: string | null
  readonly supplierInvoiceDate?: string | null
  readonly note?: string | null
}
