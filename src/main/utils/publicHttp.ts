import { isIP } from 'net'
import { CPX_GUARD_REFUSED, codedError } from '../resolve/plugin/errors'
import { resolveAllPublicOrThrow, type ResolveAll } from '../resolve/plugin/net-guard'
import { get as httpGet, type Response } from './chromeRequest'
import { parsePublicHttpUrl } from './url'

export interface PublicHttpOptions {
  timeout?: number
  responseType?: 'text' | 'json' | 'arraybuffer'
  headers?: Record<string, string>
  maxRedirects?: number
}

export interface PublicHttpDeps {
  resolveAll?: ResolveAll
  request?: typeof httpGet
}

function hostnameWithoutBrackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
}

export function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

export async function getPublicUrl<T = unknown>(
  rawUrl: string,
  options: PublicHttpOptions = {},
  deps: PublicHttpDeps = {}
): Promise<Response<T>> {
  const request = deps.request ?? httpGet
  let current = parsePublicHttpUrl(rawUrl)
  const maxRedirects = options.maxRedirects ?? 5
  const visited = new Set<string>([current.toString()])
  let redirects = 0

  for (;;) {
    const host = hostnameWithoutBrackets(current.hostname)
    if (!isIP(host)) {
      await resolveAllPublicOrThrow(host, deps.resolveAll)
    }

    const response = await request<T>(current.toString(), {
      timeout: options.timeout,
      responseType: options.responseType,
      headers: options.headers,
      followRedirect: false,
      maxRedirects: 1
    })

    if (!isRedirectStatus(response.status)) return response

    const location = response.headers.location
    if (!location) {
      throw new Error(`Redirect response ${response.status} is missing a Location header`)
    }
    if (redirects >= maxRedirects) {
      throw new Error(`Too many redirects (>${maxRedirects})`)
    }
    let next: URL
    try {
      next = parsePublicHttpUrl(new URL(location, current).toString())
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      throw codedError(`Refusing redirect: ${message}`, CPX_GUARD_REFUSED, 'possibly-sent')
    }
    const key = next.toString()
    if (visited.has(key)) {
      throw new Error(`Redirect loop detected: ${key}`)
    }
    visited.add(key)
    redirects++
    current = next
  }
}
