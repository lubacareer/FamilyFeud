import { isIP, isIPv4, SocketAddress } from 'node:net'

function originOf(value: string): string | undefined {
  // An Origin carries a scheme, host and optional port. Configuration may include a trailing slash.
  if (!/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(value)) return
  try {
    return new URL(value).origin
  } catch {
    return
  }
}

function canonicalAddress(value: string): string | undefined {
  const family = isIP(value)
  if (family === 4) return value
  if (family !== 6 || value.includes('%')) return
  const address = new SocketAddress({ family: 'ipv6', address: value }).address
  const ipv4 = address.slice('::ffff:'.length)
  return address.startsWith('::ffff:') && isIPv4(ipv4) ? ipv4 : address
}

export class ProxyPolicy {
  private readonly publicOrigin?: string
  private readonly trustedPeers = new Set<string>()

  constructor(publicOrigin?: string, trustedProxyIps?: string) {
    if (publicOrigin?.trim()) {
      this.publicOrigin = originOf(publicOrigin.trim())
      if (!this.publicOrigin)
        throw new Error('PUBLIC_ORIGIN must be an HTTP or HTTPS origin.')
    }
    if (trustedProxyIps?.trim()) {
      for (const item of trustedProxyIps.split(',')) {
        const address = canonicalAddress(item.trim())
        if (!address)
          throw new Error(
            'TRUSTED_PROXY_IPS must be a comma-separated list of exact IP addresses.',
          )
        this.trustedPeers.add(address)
      }
    }
  }

  allowsOrigin(
    origin: string | undefined,
    host: string | undefined,
    secure = false,
  ): boolean {
    if (origin === undefined) return true
    const supplied = originOf(origin)
    const directOrigin =
      host && originOf((secure ? 'https://' : 'http://') + host)
    return (
      supplied !== undefined && supplied === (this.publicOrigin ?? directOrigin)
    )
  }

  clientAddress(
    peer: string,
    forwarded: string | string[] | undefined,
  ): string {
    const direct = canonicalAddress(peer) ?? peer
    if (!this.trustedPeers.has(direct) || !forwarded) return direct
    const header = Array.isArray(forwarded) ? forwarded.at(-1) : forwarded
    // The immediate trusted proxy writes its observed address at the right edge.
    const last = header?.slice(header.lastIndexOf(',') + 1).trim()
    return (last && canonicalAddress(last)) || direct
  }
}
