export * from '~/lib/business-type'

/** Default roles that only make sense for F&B; they are not seeded for a RETAIL tenant. */
export const FNB_ONLY_ROLE_CODES: readonly string[] = ['WAITER']
