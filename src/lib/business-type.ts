/** Business type of a tenant: which feature families its back-office and POS show. */
export const BUSINESS_TYPES = ['FNB', 'RETAIL', 'BOTH'] as const

export type BusinessType = (typeof BUSINESS_TYPES)[number]

/** Type of every tenant that existed before the column was added. */
export const DEFAULT_BUSINESS_TYPE: BusinessType = 'BOTH'

export function isBusinessType(value: unknown): value is BusinessType {
  return typeof value === 'string' && (BUSINESS_TYPES as readonly string[]).includes(value)
}

/** Parses a wire or database value; a missing or unknown value is treated as `BOTH`. */
export function parseBusinessType(value: unknown): BusinessType {
  return isBusinessType(value) ? value : DEFAULT_BUSINESS_TYPE
}

/** True when the tenant may use F&B features (tables, bills, waiter registers). */
export function businessTypeAllowsFnb(type: BusinessType): boolean {
  return type !== 'RETAIL'
}
