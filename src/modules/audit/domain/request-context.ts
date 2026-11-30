/** Truncates an IP for audit storage: IPv4 to /24, IPv6 to /48. Returns null for unparsable input. */
export function truncateIp(raw: string): string | null {
  const ip = raw.trim()
  if (ip.length === 0 || ip.length > 45) return null

  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip)
  const v4 = mapped ? mapped[1]! : ip
  const m4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(v4)
  if (m4) {
    const octets = m4.slice(1, 5).map(Number)
    if (octets.some((o) => o > 255)) return null
    return `${octets[0]}.${octets[1]}.${octets[2]}.0/24`
  }

  if (!ip.includes(':')) return null
  const groups = expandIpv6(ip)
  if (!groups) return null
  return `${groups[0]}:${groups[1]}:${groups[2]}::/48`
}

function expandIpv6(ip: string): string[] | null {
  const parts = ip.split('::')
  if (parts.length > 2) return null
  const head = parts[0] ? parts[0].split(':') : []
  const tail = parts.length === 2 && parts[1] ? parts[1].split(':') : []
  let groups: string[]
  if (parts.length === 1) {
    if (head.length !== 8) return null
    groups = head
  } else {
    const missing = 8 - head.length - tail.length
    if (missing < 1) return null
    groups = [...head, ...Array<string>(missing).fill('0'), ...tail]
  }
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null
  return groups.map((g) => g.toLowerCase().replace(/^0+(?=.)/, ''))
}

/** Browser family from a User-Agent header. Never stores the full header. */
export function uaFamily(raw: string): string {
  const ua = raw.slice(0, 400)
  if (/Edg(e|A|iOS)?\//.test(ua)) return 'Edge'
  if (/OPR\/|Opera/.test(ua)) return 'Opera'
  if (/Firefox\/|FxiOS\//.test(ua)) return 'Firefox'
  if (/Chrome\/|CriOS\//.test(ua)) return 'Chrome'
  if (/Safari\//.test(ua)) return 'Safari'
  return 'Other'
}
