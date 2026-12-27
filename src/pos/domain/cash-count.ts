export const RUPIAH_DENOMINATIONS = [100_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000, 500, 200, 100] as const

/** Sum of notes and coins; the counts are only a typing aid and are never stored (BR-SHF-017). */
export function sumDenominations(counts: Readonly<Record<number, number>>): number {
  return RUPIAH_DENOMINATIONS.reduce((total, value) => total + value * (counts[value] ?? 0), 0)
}
