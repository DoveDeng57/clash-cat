import { describe, expect, it, vi } from 'vitest'
import { CPX_GUARD_REFUSED } from '../resolve/plugin/errors'
import { getPublicUrl } from './publicHttp'
import type { Response } from './chromeRequest'

function response(status: number, overrides: Partial<Response<unknown>> = {}): Response<unknown> {
  return {
    data: '',
    status,
    statusText: '',
    headers: {},
    url: 'https://example.test/',
    ...overrides
  }
}

describe('getPublicUrl', () => {
  it('rejects literal private addresses before making a request', async () => {
    const request = vi.fn()
    await expect(
      getPublicUrl('http://127.0.0.1/secret', {}, { request: request as never })
    ).rejects.toThrow(/private or local host/)
    expect(request).not.toHaveBeenCalled()
  })

  it('rejects a hostname that resolves to a private address without making a request', async () => {
    const request = vi.fn()
    const resolveAll = vi.fn().mockResolvedValue([{ address: '127.0.0.1', family: 4 }])
    await expect(
      getPublicUrl('http://localtest.me/', {}, { resolveAll, request: request as never })
    ).rejects.toMatchObject({ code: CPX_GUARD_REFUSED })
    expect(resolveAll).toHaveBeenCalledWith('localtest.me')
    expect(request).not.toHaveBeenCalled()
  })

  it('rejects a redirect to a literal private address without requesting the second hop', async () => {
    const request = vi.fn().mockResolvedValueOnce(
      response(302, {
        headers: { location: 'http://127.0.0.1/secret' },
        url: 'https://public.example/start'
      })
    )
    const resolveAll = vi.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }])
    await expect(
      getPublicUrl('https://public.example/start', {}, { resolveAll, request: request as never })
    ).rejects.toMatchObject({ code: CPX_GUARD_REFUSED })
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(
      'https://public.example/start',
      expect.objectContaining({ followRedirect: false })
    )
  })

  it('validates DNS for every redirect hop and rejects private resolution', async () => {
    const request = vi.fn().mockResolvedValueOnce(
      response(307, {
        headers: { location: 'https://internal.example/secret' },
        url: 'https://public.example/start'
      })
    )
    const resolveAll = vi.fn(async (hostname: string) =>
      hostname === 'internal.example'
        ? [{ address: '10.0.0.5', family: 4 as const }]
        : [{ address: '93.184.216.34', family: 4 as const }]
    )
    await expect(
      getPublicUrl('https://public.example/start', {}, { resolveAll, request: request as never })
    ).rejects.toMatchObject({ code: CPX_GUARD_REFUSED })
    expect(resolveAll).toHaveBeenCalledWith('public.example')
    expect(resolveAll).toHaveBeenCalledWith('internal.example')
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('follows relative redirects and returns the final public response', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        response(302, {
          headers: { location: '/next' },
          url: 'https://public.example/start'
        })
      )
      .mockResolvedValueOnce(
        response(200, {
          data: 'ok',
          url: 'https://public.example/next'
        })
      )
    const resolveAll = vi.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }])
    await expect(
      getPublicUrl<string>(
        'https://public.example/start',
        { timeout: 1234, responseType: 'text' },
        { resolveAll, request: request as never }
      )
    ).resolves.toMatchObject({ status: 200, data: 'ok' })
    expect(resolveAll).toHaveBeenCalledTimes(2)
    expect(request).toHaveBeenNthCalledWith(2, 'https://public.example/next', {
      timeout: 1234,
      responseType: 'text',
      headers: undefined,
      followRedirect: false,
      maxRedirects: 1
    })
  })

  it('rejects redirect loops, excessive hops and missing Location headers', async () => {
    const resolveAll = vi.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }])
    const loopRequest = vi.fn().mockResolvedValue(
      response(302, {
        headers: { location: 'https://public.example/start' },
        url: 'https://public.example/start'
      })
    )
    await expect(
      getPublicUrl(
        'https://public.example/start',
        {},
        { resolveAll, request: loopRequest as never }
      )
    ).rejects.toThrow(/Redirect loop/)

    const chainRequest = vi
      .fn()
      .mockResolvedValueOnce(
        response(302, { headers: { location: '/two' }, url: 'https://public.example/one' })
      )
      .mockResolvedValueOnce(
        response(302, { headers: { location: '/three' }, url: 'https://public.example/two' })
      )
    await expect(
      getPublicUrl(
        'https://public.example/one',
        { maxRedirects: 1 },
        { resolveAll, request: chainRequest as never }
      )
    ).rejects.toThrow(/Too many redirects/)

    const missingLocation = vi.fn().mockResolvedValue(response(302))
    await expect(
      getPublicUrl(
        'https://public.example/start',
        {},
        { resolveAll, request: missingLocation as never }
      )
    ).rejects.toThrow(/missing a Location/)
  })
})
