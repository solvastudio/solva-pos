import { useQuery } from '@tanstack/react-query'
import { dualTaxStateQueryOptions } from '~/queries/catalog.queries'

/** `hasDualTaxOutlet` is false until the query resolves, so the extra field never flashes in wrongly. */
export function useDualTaxState(tenantSlug: string): { hasDualTaxOutlet: boolean } {
  const { data } = useQuery(dualTaxStateQueryOptions(tenantSlug))
  return { hasDualTaxOutlet: data?.hasDualTaxOutlet ?? false }
}
