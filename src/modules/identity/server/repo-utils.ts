/** Lower-cases a database value (UUID or email) after coercing it to a string. */
export function lower(value: unknown): string {
  return String(value).toLowerCase()
}
