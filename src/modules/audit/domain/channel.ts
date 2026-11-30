export const AUDIT_CHANNELS = ['ADMIN', 'IMPORT', 'POS', 'SYSTEM', 'PLATFORM'] as const

export type AuditChannel = (typeof AUDIT_CHANNELS)[number]

const CHANNEL_SET = new Set<string>(AUDIT_CHANNELS)

export function isAuditChannel(value: string): value is AuditChannel {
  return CHANNEL_SET.has(value)
}
