function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b] = parts
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 0 && parts[2] === 0) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 198 && (b === 18 || b === 19)) return true
  if (a === 198 && b === 51 && parts[2] === 100) return true
  if (a === 203 && b === 0 && parts[2] === 113) return true
  if (a >= 224) return true
  return false
}

function isForbiddenHost(hostname: string): boolean {
  let host = hostname.toLowerCase()
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  if (host.endsWith('.')) host = host.slice(0, -1)
  if (host === '' || host === 'localhost' || host.endsWith('.localhost')) return true
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return isPrivateIpv4(host)
  if (host.includes(':')) {
    if (host === '::' || host === '::1') return true
    if (/^(fe[89ab]|f[cd]|ff)/.test(host)) return true
    const mapped = host.match(/(?:^|:)ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/)
    if (mapped) return isPrivateIpv4(mapped[1])
  }
  return false
}

export function parseOverrideUrl(raw: string): URL {
  let parsed: URL
  try {
    parsed = new URL(raw.trim())
  } catch {
    throw new Error('Invalid override URL')
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Override URL must use https://')
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('Override URL must not contain credentials')
  }
  if (!parsed.hostname) {
    throw new Error('Override URL must include a host')
  }
  if (isForbiddenHost(parsed.hostname)) {
    throw new Error('Override URL must not target a private or local host')
  }
  return parsed
}
