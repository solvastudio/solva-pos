/** Sign-in name typed on the POS (BR-AUT-003): 3-20 lowercase letters or digits, unique per tenant. */
export const USERNAME_PATTERN = /^[a-z0-9]{3,20}$/

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase()
}

export function isValidUsername(value: string): boolean {
  return USERNAME_PATTERN.test(value)
}

/** Base name suggested from a display name; the caller adds a number when it is taken. */
export function usernameStem(displayName: string): string {
  const letters = displayName.toLowerCase().replace(/[^a-z0-9]/g, '')
  return letters.length >= 3 ? letters.slice(0, 16) : 'user'
}
