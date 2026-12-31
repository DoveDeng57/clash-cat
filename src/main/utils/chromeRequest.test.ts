import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

class FakeRequest extends EventEmitter {
  headers: Record<string, string> = {}
  aborted = false
  written: Array<string | Buffer> = []
  setHeader(key: string, value: string): void {
    this.headers[key] = value
  }
  write(data: string | Buffer): void {
    this.written.push(data)
  }
  end(): void {
    return
  }
  abort(): void {
    this.aborted = true
  }
}

class FakeResponse extends EventEmitter {
  statusCode = 200
  statusMessage = 'OK'
  rawHeaders: string[]
  destroyed = false
  constructor(rawHeaders: string[] = []) {
    super()
    this.rawHeaders = rawHeaders
  }
  destroy(): void {
    this.destroyed = true
  }
}

const mocks = vi.hoisted(() => {
  const requests: FakeRequest[] = []
  return {
    requests,
    netRequest: vi.fn((options: { session: unknown }) => {
      const req = new FakeRequest()
      ;(req as unknown as { options: unknown }).options = options
      requests.push(req)
      return req
    }),
    fromPartition: vi.fn(),
    setProxy: vi.fn()
  }
})

vi.mock('electron', () => {
  const defaultSession = { kind: 'default' }
  return {
    session: {
      defaultSession,
      fromPartition: (...args: unknown[]) => mocks.fromPartition(...args)
    },
    net: {
      request: (options: { session: unknown }) => mocks.netRequest(options)
    }
  }
})

type Mod = typeof import('./chromeRequest')

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe('chromeRequest', () => {
  let mod: Mod

  beforeEach(async () => {
    vi.resetModules()
    mocks.requests.length = 0
    mocks.netRequest.mockClear()
    mocks.fromPartition.mockClear()
    mocks.setProxy.mockReset()
    // default: every new session gets a resolved (or failing) setProxy set by the test
    mocks.fromPartition.mockImplementation((...args: unknown[]) => {
      const session = {
        kind: 'proxy',
        args,
        setProxy: mocks.setProxy
      }
      return session
    })
    mod = await import('./chromeRequest')
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('rebuilds the proxy session after setProxy failure for the same URL', async () => {
    mocks.setProxy.mockRejectedValueOnce(new Error('proxy down'))
    mocks.setProxy.mockResolvedValueOnce(undefined)
    const proxy = { protocol: 'http' as const, host: '127.0.0.1', port: 7890 }

    await expect(mod.request('https://example.test/', { proxy, timeout: 0 })).rejects.toThrow(
      /Failed to setup proxy/
    )

    const pending = mod.request('https://example.test/', { proxy, timeout: 0 })
    await flush()
    expect(mocks.requests).toHaveLength(1)
    const res = new FakeResponse(['Content-Type', 'text/plain'])
    res.statusCode = 200
    mocks.requests[0].emit('response', res)
    res.emit('data', Buffer.from('ok'))
    res.emit('end')
    await expect(pending).resolves.toMatchObject({ data: 'ok', status: 200 })
    expect(mocks.fromPartition).toHaveBeenCalledTimes(2)
    expect(mocks.setProxy).toHaveBeenCalledTimes(2)
  })

  it('isolates concurrent requests using different proxies', async () => {
    const resolvers: Array<() => void> = []
    mocks.setProxy.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve)
        })
    )
    const p1 = mod.request('https://a.test/', {
      proxy: { protocol: 'http', host: '127.0.0.1', port: 1080 },
      timeout: 0
    })
    const p2 = mod.request('https://b.test/', {
      proxy: { protocol: 'socks5', host: '127.0.0.2', port: 1081 },
      timeout: 0
    })
    await flush()
    expect(mocks.fromPartition).toHaveBeenCalledTimes(2)
    resolvers.forEach((resolve) => resolve())
    await flush()
    expect(mocks.requests).toHaveLength(2)
    const sessions = mocks.requests.map(
      (req) => (req as unknown as { options: { session: { args: string[] } } }).options.session
    )
    expect(sessions[0].args[0]).not.toBe(sessions[1].args[0])
    for (const [index, pending] of [p1, p2].entries()) {
      const res = new FakeResponse()
      mocks.requests[index].emit('response', res)
      res.emit('end')
      await pending
    }
  })

  it('aborts and rejects responses larger than 32 MiB', async () => {
    const pending = mod.request('https://big.test/', { timeout: 0 })
    await flush()
    const req = mocks.requests[0]
    const res = new FakeResponse(['Content-Length', String(33 * 1024 * 1024)])
    req.emit('response', res)
    res.emit('data', Buffer.alloc(16 * 1024 * 1024))
    res.emit('data', Buffer.alloc(17 * 1024 * 1024))
    await expect(pending).rejects.toThrow(/exceeds maximum size/)
    expect(req.aborted).toBe(true)
    expect(res.destroyed).toBe(true)
  })

  it('cleans up timers and listeners after timeout', async () => {
    vi.useFakeTimers()
    const pending = mod.request('https://slow.test/', { timeout: 1000 })
    await vi.advanceTimersByTimeAsync(0)
    const req = mocks.requests[0]
    expect(req.listenerCount('response')).toBe(1)
    vi.advanceTimersByTime(1000)
    await expect(pending).rejects.toThrow(/Request timeout after 1000ms/)
    expect(req.aborted).toBe(true)
    expect(req.listenerCount('response')).toBe(0)
    expect(req.listenerCount('error')).toBe(0)
    // Late events must not trigger the removed request handlers.
    req.on('error', () => {})
    expect(() => req.emit('error', new Error('late'))).not.toThrow()
  })

  it('handles redirect limits', async () => {
    const pending = mod.request('https://redirect.test/', { maxRedirects: 1, timeout: 0 })
    await flush()
    const req = mocks.requests[0]
    req.emit('redirect')
    req.emit('redirect')
    await expect(pending).rejects.toThrow(/Too many redirects/)
    expect(req.aborted).toBe(true)
  })

  it('returns a synthetic response for manual redirects and aborts the original request', async () => {
    const pending = mod.request('https://a.test/start', {
      followRedirect: false,
      timeout: 0,
      responseType: 'text'
    })
    await flush()
    const req = mocks.requests[0]
    req.emit('redirect', 302, 'GET', 'https://b.test/next', {
      Location: ['https://b.test/next'],
      'X-Test': ['one', 'two']
    })
    await expect(pending).resolves.toEqual({
      data: '',
      status: 302,
      statusText: '',
      headers: { location: 'https://b.test/next', 'x-test': 'one, two' },
      url: 'https://a.test/start'
    })
    expect(req.aborted).toBe(true)
    expect(req.listenerCount('response')).toBe(0)
    expect(req.listenerCount('redirect')).toBe(0)
  })

  it('cleans up and aborts the request when setHeader throws', async () => {
    vi.spyOn(FakeRequest.prototype, 'setHeader').mockImplementation(() => {
      throw new Error('bad header')
    })
    const pending = mod.request('https://api.test/', {
      headers: { 'x-bad': '1' },
      timeout: 1000
    })
    await expect(pending).rejects.toThrow(/bad header/)
    const req = mocks.requests[0]
    expect(req.aborted).toBe(true)
    expect(req.listenerCount('response')).toBe(0)
    expect(req.listenerCount('redirect')).toBe(0)
    expect(req.listenerCount('error')).toBe(0)
    expect(req.listenerCount('abort')).toBe(0)
  })

  it('does not enable session cookies and never mutates caller headers', async () => {
    const headers = { Accept: 'application/json' }
    const postOptions = { headers: { 'x-test': '1' } }
    const pending = mod.post('https://api.test/', { a: 1 }, postOptions)
    await flush()
    const req = mocks.requests[0]
    const requestOptions = (req as unknown as { options: { useSessionCookies: boolean } }).options
    expect(requestOptions.useSessionCookies).toBe(false)
    expect(req.headers['content-type']).toBe('application/json')
    expect(req.headers['x-test']).toBe('1')
    expect(postOptions.headers).toEqual({ 'x-test': '1' })

    const pendingGet = mod.get('https://api.test/', { headers, timeout: 0 })
    await flush()
    expect(headers).toEqual({ Accept: 'application/json' })
    const res = new FakeResponse()
    mocks.requests[0].emit('response', res)
    res.emit('end')
    await pending
    const res2 = new FakeResponse()
    mocks.requests[1].emit('response', res2)
    res2.emit('end')
    await pendingGet
  })

  it('caps pooled proxy sessions at 8', async () => {
    mocks.setProxy.mockResolvedValue(undefined)
    for (let i = 0; i < 9; i++) {
      const pending = mod.request('https://example.test/', {
        proxy: { protocol: 'http', host: '127.0.0.1', port: 1000 + i },
        timeout: 0
      })
      await flush()
      const res = new FakeResponse()
      mocks.requests[mocks.requests.length - 1].emit('response', res)
      res.emit('end')
      await pending
    }
    expect(mocks.fromPartition).toHaveBeenCalledTimes(9)
    // Re-requesting the oldest evicted slot creates a new partition session.
    const pending = mod.request('https://example.test/', {
      proxy: { protocol: 'http', host: '127.0.0.1', port: 1000 },
      timeout: 0
    })
    await flush()
    const res = new FakeResponse()
    mocks.requests[mocks.requests.length - 1].emit('response', res)
    res.emit('end')
    await pending
    expect(mocks.fromPartition).toHaveBeenCalledTimes(10)
  })
})
