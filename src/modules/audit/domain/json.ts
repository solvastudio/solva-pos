export type AuditJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly AuditJsonValue[]
  | { readonly [key: string]: AuditJsonValue }

export type AuditJsonObject = { readonly [key: string]: AuditJsonValue }

/** The value as an object, or `null` for `null`, `undefined`, arrays, and scalars. */
export function asJsonObject(value: AuditJsonValue | undefined): AuditJsonObject | null {
  return value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value)
    ? (value as AuditJsonObject)
    : null
}

/** True for the `{added, removed, changed}` shape the diff engine writes for list fields. */
export function isListDiffValue(value: AuditJsonValue | undefined): boolean {
  const o = asJsonObject(value)
  return o !== null && Array.isArray(o.added) && Array.isArray(o.removed) && Array.isArray(o.changed)
}
