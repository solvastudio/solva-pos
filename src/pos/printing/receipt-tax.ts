export interface ReceiptTaxRow {
  readonly code: 'PB1' | 'PPN'
  readonly rate: string
  readonly amount: number
}

/** Tax rows of a PPN_PB1 sale, PB1 first; empty for any other profile or when nothing was charged. */
export function dualTaxRows(
  sale: { tax_profile: string; ppn_rate?: string | null; pb1_rate?: string | null },
  lines: ReadonlyArray<{ tax_code?: 'NONE' | 'PPN' | 'PB1' | null; tax_alloc: number }>,
): ReceiptTaxRow[] {
  if (sale.tax_profile !== 'PPN_PB1' || sale.ppn_rate == null || sale.pb1_rate == null) return []
  const totals = { PB1: 0, PPN: 0 }
  for (const l of lines) {
    if (l.tax_code === 'PB1' || l.tax_code === 'PPN') totals[l.tax_code] += l.tax_alloc
  }
  const rows: ReceiptTaxRow[] = [
    { code: 'PB1', rate: sale.pb1_rate, amount: totals.PB1 },
    { code: 'PPN', rate: sale.ppn_rate, amount: totals.PPN },
  ]
  return rows.filter((r) => r.amount > 0)
}
