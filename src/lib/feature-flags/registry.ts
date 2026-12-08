/** Integer parameter of a feature flag (ARCHITECTURE feature-flag numeric params). */
export interface FeatureFlagIntParam {
  readonly type: 'int'
  readonly min: number
  readonly max: number
  readonly default: number
  /** i18n key of the input label on the Features page. */
  readonly labelKey: string
}

export interface FeatureFlagDefinition {
  readonly default: boolean
  readonly failMode: 'closed' | 'open'
  readonly description: string
  /** i18n key shown on the Features page instead of `description` when present. */
  readonly descriptionKey?: string
  readonly params?: Readonly<Record<string, FeatureFlagIntParam>>
}

export const GR_PRICE_WARNING_FLAG_KEY = 'inventory.gr_price_warning'

/** GR price deviation warning (BR-STK-038); read only by the server when a goods receipt is saved. */
export const GR_PRICE_WARNING_FLAG: FeatureFlagDefinition = {
  default: true,
  failMode: 'open',
  description: 'Warn when a goods receipt net unit price deviates from previous purchase prices.',
  descriptionKey: 'admin.features.flag.grPriceWarning',
  params: {
    threshold_pct: {
      type: 'int',
      min: 1,
      max: 100,
      default: 30,
      labelKey: 'admin.features.param.thresholdPct',
    },
  },
}

const BASE_FEATURE_FLAGS = {
  [GR_PRICE_WARNING_FLAG_KEY]: GR_PRICE_WARNING_FLAG,
} as const satisfies Record<string, FeatureFlagDefinition>

const E2E_FEATURE_FLAGS: Record<string, FeatureFlagDefinition> = {
  'e2e.sample': {
    default: false,
    failMode: 'closed',
    description: 'E2E acceptance test feature flag (active only under VITE_E2E=1).',
  },
}

function isE2eRegistryEnabled(): boolean {
  if (
    typeof import.meta !== 'undefined' &&
    (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_E2E === '1'
  ) {
    return true
  }
  return typeof process !== 'undefined' && process.env?.VITE_E2E === '1'
}

/**
 * Closed compile-time registry of tenant feature flags.
 * `e2e.sample` replaces base flags only when `VITE_E2E=1` for acceptance testing.
 */
export const FEATURE_FLAGS: Readonly<Record<string, FeatureFlagDefinition>> =
  isE2eRegistryEnabled() ? E2E_FEATURE_FLAGS : BASE_FEATURE_FLAGS

export type FeatureKey = keyof typeof BASE_FEATURE_FLAGS
