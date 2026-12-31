import { net, session } from 'electron'

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH'
  headers?: Record<string, string>
  body?: string | Buffer
  proxy?:
    | {
        protocol: 'http' | 'https' | 'socks5'
        host: string
        port: number
      }
    | false
  timeout?: number
  responseType?: 'text' | 'json' | 'arraybuffer'
  followRedirect?: boolean
  maxRedirects?: number
  onProgress?: (loaded: number, total: number) => void
}

export interface Response<T = unknown> {
  data: T
  status: number
  statusText: string
  headers: Record<string, string>
  url: string
}

type ProxyConfig = NonNullable<Exclude<RequestOptions['proxy'], false>>
type ProxySlot = {
  session: Electron.Session
  ready: Promise<void>
}

const MAX_PROXY_SLOTS = 8
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024

const proxySlots = new Map<string, ProxySlot>()

function normalizeProxyUrl(proxy: ProxyConfig): string {
  if (!proxy.protocol || !proxy.host || !Number.isInteger(proxy.port)) {
    throw new Error('Invalid proxy configuration')
  }
  if (proxy.port <= 0 || proxy.port > 65535) {
    throw new Error(`Invalid proxy port: ${proxy.port}`)
  }
  const host =
    proxy.host.includes(':') && !proxy.host.startsWith('[') ? `[${proxy.host}]` : proxy.host
  return `${proxy.protocol}://${host.toLowerCase()}:${proxy.port}`
}

// FNV-1a 32-bit hash, sufficient for deterministic partition names.
function hashKey(value: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function evictOldestSlot(): void {
  const oldest = proxySlots.keys().next()
  if (!oldest.done) proxySlots.delete(oldest.value)
}

function getProxySession(proxyUrl: string): Promise<Electron.Session> {
  const existing = proxySlots.get(proxyUrl)
  if (existing) {
    // Refresh LRU order
    proxySlots.delete(proxyUrl)
    proxySlots.set(proxyUrl, existing)
    return existing.ready.then(() => existing.session)
  }

  while (proxySlots.size >= MAX_PROXY_SLOTS) evictOldestSlot()

  const proxySession = session.fromPartition(`proxy-requests-${hashKey(proxyUrl)}`, {
    cache: false
  })
  const slot: ProxySlot = {
    session: proxySession,
    ready: Promise.resolve()
  }
  slot.ready = proxySession.setProxy({ proxyRules: proxyUrl }).catch((error: unknown) => {
    // Drop the failed slot so the next request rebuilds the session and retries setProxy.
    if (proxySlots.get(proxyUrl) === slot) proxySlots.delete(proxyUrl)
    throw error
  })
  proxySlots.set(proxyUrl, slot)
  return slot.ready.then(() => proxySession)
}

export function clearProxySessionPool(): void {
  proxySlots.clear()
}

function buildRequestError(message: string, cause?: unknown): Error {
  return cause === undefined ? new Error(message) : new Error(`${message}: ${String(cause)}`)
}

/**
 * Make HTTP request using Chromium's network stack (via electron.net)
 * This provides better compatibility, HTTP/2 support, and system certificate integration
 */
export async function request<T = unknown>(
  url: string,
  options: RequestOptions = {}
): Promise<Response<T>> {
  const {
    method = 'GET',
    headers = {},
    body,
    proxy,
    timeout = 30000,
    responseType = 'text',
    followRedirect = true,
    maxRedirects = 20,
    onProgress
  } = options

  let sessionToUse: Electron.Session = session.defaultSession

  if (proxy) {
    try {
      const proxyUrl = normalizeProxyUrl(proxy)
      sessionToUse = await getProxySession(proxyUrl)
    } catch (error: unknown) {
      throw buildRequestError('Failed to setup proxy', error)
    }
  }

  return new Promise((resolve, reject) => {
    let settled = false
    let timeoutId: NodeJS.Timeout | undefined
    let req: Electron.ClientRequest | null = null
    let res: Electron.IncomingMessage | null = null

    interface RequestListeners {
      redirect: (...args: unknown[]) => void
      response: (response: Electron.IncomingMessage) => void
      error: (error: unknown) => void
      abort: () => void
    }
    interface ResponseListeners {
      data: (chunk: Buffer) => void
      end: () => void
      error: (error: unknown) => void
    }

    let reqListeners: RequestListeners | null = null
    let resListeners: ResponseListeners | null = null

    const detach = (): void => {
      if (req && reqListeners) {
        req.removeListener('redirect', reqListeners.redirect as never)
        req.removeListener('response', reqListeners.response as never)
        req.removeListener('error', reqListeners.error as never)
        req.removeListener('abort', reqListeners.abort as never)
      }
      if (res && resListeners) {
        res.removeListener('data', resListeners.data as never)
        res.removeListener('end', resListeners.end as never)
        res.removeListener('error', resListeners.error as never)
      }
      reqListeners = null
      resListeners = null
    }

    const cleanup = (abortInFlight: boolean): void => {
      if (timeoutId) {
        clearTimeout(timeoutId)
        timeoutId = undefined
      }
      detach()
      if (abortInFlight && req) {
        try {
          req.abort()
        } catch {
          // request already finished
        }
      }
      if (abortInFlight && res) {
        const destroyable = res as unknown as { destroy?: () => void }
        try {
          destroyable.destroy?.()
        } catch {
          // response already closed
        }
      }
    }

    const fail = (error: unknown): void => {
      if (settled) return
      settled = true
      cleanup(true)
      reject(error instanceof Error ? error : new Error(String(error)))
    }

    const succeed = (value: Response<T>, abortInFlight = false): void => {
      if (settled) return
      settled = true
      cleanup(abortInFlight)
      resolve(value)
    }

    try {
      req = net.request({
        method,
        url,
        session: sessionToUse,
        redirect: followRedirect ? 'follow' : 'manual',
        useSessionCookies: false
      })
    } catch (error: unknown) {
      reject(error instanceof Error ? error : new Error(String(error)))
      return
    }

    // Copy caller headers so they are never mutated.
    const requestHeaders = { ...headers }
    try {
      Object.entries(requestHeaders).forEach(([key, value]) => {
        req?.setHeader(key, value)
      })
    } catch (error: unknown) {
      fail(error)
      return
    }

    let redirectCount = 0
    const chunks: Buffer[] = []
    let loadedSize = 0
    let totalSize = 0

    const listeners: RequestListeners = {
      redirect: (...args: unknown[]) => {
        redirectCount++
        if (redirectCount > maxRedirects) {
          fail(new Error(`Too many redirects (>${maxRedirects})`))
          return
        }
        if (followRedirect) return
        const status = typeof args[0] === 'number' ? args[0] : 302
        const rawRedirectHeaders =
          args[3] && typeof args[3] === 'object'
            ? (args[3] as Record<string, string | string[]>)
            : {}
        const redirectHeaders: Record<string, string> = {}
        for (const [key, value] of Object.entries(rawRedirectHeaders)) {
          redirectHeaders[key.toLowerCase()] = Array.isArray(value)
            ? value.join(', ')
            : String(value)
        }
        const emptyData = (
          responseType === 'arraybuffer' ? Buffer.alloc(0) : responseType === 'json' ? null : ''
        ) as T
        succeed(
          {
            data: emptyData,
            status: status,
            statusText: '',
            headers: redirectHeaders,
            url
          },
          true
        )
      },
      response: (response: Electron.IncomingMessage) => {
        res = response
        const { statusCode, statusMessage } = response

        const responseHeaders: Record<string, string> = {}
        const rawHeaders = response.rawHeaders || []
        for (let i = 0; i < rawHeaders.length; i += 2) {
          responseHeaders[rawHeaders[i].toLowerCase()] = rawHeaders[i + 1]
        }
        totalSize = parseInt(responseHeaders['content-length'] || '0', 10) || 0

        const responseListeners: ResponseListeners = {
          data: (chunk: Buffer) => {
            if (settled) return
            const size = Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(String(chunk))
            loadedSize += size
            if (loadedSize > MAX_RESPONSE_BYTES) {
              fail(new Error(`Response exceeds maximum size (${MAX_RESPONSE_BYTES} bytes)`))
              return
            }
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
            if (onProgress && totalSize > 0) {
              try {
                onProgress(loadedSize, totalSize)
              } catch {
                // progress callback must not break the transfer
              }
            }
          },
          end: () => {
            if (settled) return
            const buffer = Buffer.concat(chunks)
            let data: unknown
            try {
              switch (responseType) {
                case 'json':
                  data = JSON.parse(buffer.toString('utf-8'))
                  break
                case 'arraybuffer':
                  data = buffer
                  break
                case 'text':
                default:
                  data = buffer.toString('utf-8')
              }
            } catch (error: unknown) {
              fail(new Error(`Failed to parse response: ${String(error)}`))
              return
            }

            succeed({
              data: data as T,
              status: statusCode,
              statusText: statusMessage,
              headers: responseHeaders,
              url
            })
          },
          error: (error: unknown) => fail(error)
        }
        resListeners = responseListeners
        response.on('data', responseListeners.data as never)
        response.on('end', responseListeners.end as never)
        response.on('error', responseListeners.error as never)
      },
      error: (error: unknown) => fail(error),
      abort: () => fail(new Error('Request aborted'))
    }

    reqListeners = listeners
    req.on('redirect', listeners.redirect as never)
    req.on('response', listeners.response as never)
    req.on('error', listeners.error as never)
    req.on('abort', listeners.abort as never)

    if (timeout > 0) {
      timeoutId = setTimeout(() => {
        fail(new Error(`Request timeout after ${timeout}ms`))
      }, timeout)
    }

    try {
      if (body) {
        if (typeof body === 'string') {
          req.write(body, 'utf-8')
        } else {
          req.write(body)
        }
      }
      req.end()
    } catch (error: unknown) {
      fail(error)
    }
  })
}

function buildJsonRequest<T>(
  method: NonNullable<RequestOptions['method']>,
  url: string,
  data: unknown,
  options?: Omit<RequestOptions, 'method' | 'body'>
): Promise<Response<T>> {
  const body = typeof data === 'string' ? data : JSON.stringify(data)
  const headers: Record<string, string> = { ...(options?.headers ?? {}) }
  if (typeof data !== 'string') {
    const existing = Object.keys(headers).find((key) => key.toLowerCase() === 'content-type')
    if (!existing) headers['content-type'] = 'application/json'
  }
  return request<T>(url, { ...options, method, body, headers })
}

/**
 * Convenience method for GET requests
 */
export const get = <T = unknown>(
  url: string,
  options?: Omit<RequestOptions, 'method' | 'body'>
): Promise<Response<T>> => request<T>(url, { ...options, method: 'GET' })

/**
 * Convenience method for POST requests
 */
export const post = <T = unknown>(
  url: string,
  data: unknown,
  options?: Omit<RequestOptions, 'method' | 'body'>
): Promise<Response<T>> => buildJsonRequest<T>('POST', url, data, options)

/**
 * Convenience method for PUT requests
 */
export const put = <T = unknown>(
  url: string,
  data: unknown,
  options?: Omit<RequestOptions, 'method' | 'body'>
): Promise<Response<T>> => buildJsonRequest<T>('PUT', url, data, options)

/**
 * Convenience method for DELETE requests
 */
export const del = <T = unknown>(
  url: string,
  options?: Omit<RequestOptions, 'method' | 'body'>
): Promise<Response<T>> => request<T>(url, { ...options, method: 'DELETE' })

/**
 * Convenience method for PATCH requests
 */
export const patch = <T = unknown>(
  url: string,
  data: unknown,
  options?: Omit<RequestOptions, 'method' | 'body'>
): Promise<Response<T>> => buildJsonRequest<T>('PATCH', url, data, options)
