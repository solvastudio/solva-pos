import type { FeatureFlagDefinition } from './registry'

export interface FeatureFlagRowState {
  readonly enabled: boolean
  readonly deleted: boolean
}

/**
 * Resolves a feature flag purely from its registry definition and latest synced row state.
 */
export function resolveFlag(
  def: FeatureFlagDefinition,
  row: FeatureFlagRowState | undefined,
): boolean {
  if (!row || row.deleted) {
    return def.default
  }
  return row.enabled
}

/**
 * Returns the fail-safe fallback value when flag state cannot be read.
 */
export function resolveFlagOnError(def: FeatureFlagDefinition): boolean {
  return def.failMode === 'open'
}

/**
 * Effective integer parameter: the stored value when it is an integer within [min, max], otherwise the default.
 * Throws when the definition does not declare the parameter (programming error).
 */
export function resolveIntParam(
  def: FeatureFlagDefinition,
  name: string,
  params: Readonly<Record<string, unknown>> | null | undefined,
): number {
  const spec = def.params?.[name]
  if (!spec) throw new Error(`feature flag param ${name} is not declared`)
  const raw = params?.[name]
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= spec.min && raw <= spec.max
    ? raw
    : spec.default
}
