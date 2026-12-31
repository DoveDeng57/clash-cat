import { describe, expect, it } from 'vitest'
import { isAllowedLatencyUrl, isHttpUrl, parsePublicHttpUrl, parseRemoteUrl } from './url'

describe('isHttpUrl', () => {
  it.each(['http://example.com', 'https://example.com/path?q=1', 'HTTPS://example.com'])(
    'allows web URL %s',
    (value) => {
      expect(isHttpUrl(value)).toBe(true)
    }
  )

  it.each([
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,test',
    'mailto:user@example.com',
    'sparkle://import',
    'ftp://example.com',
    '//example.com',
    '/relative',
    'https://',
    '',
    null,
    undefined,
    123,
    ['https://example.com']
  ])('rejects non-web or invalid value %j', (value) => {
    expect(isHttpUrl(value)).toBe(false)
  })
})

describe('parsePublicHttpUrl', () => {
  it('accepts public http(s) URLs', () => {
    expect(parsePublicHttpUrl('https://api.ip.sb/geoip').hostname).toBe('api.ip.sb')
    expect(parsePublicHttpUrl('http://example.com/').protocol).toBe('http:')
  })

  it.each([
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,test',
    'ftp://example.com',
    'http://127.0.0.1/',
    'http://localhost:8080/',
    'http://[::1]/',
    'http://10.0.0.1/',
    'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data',
    'http://[fe80::1]/',
    'https://user:pass@example.com/',
    '//example.com',
    '',
    null
  ])('rejects unsafe URL %j', (value) => {
    expect(() => parsePublicHttpUrl(value)).toThrow()
  })
})

describe('parseRemoteUrl', () => {
  it('requires https by default and validates host', () => {
    expect(parseRemoteUrl('https://example.com/override.js').protocol).toBe('https:')
    expect(() => parseRemoteUrl('http://example.com/a.js')).toThrow()
    expect(() => parseRemoteUrl('https://127.0.0.1/a.js')).toThrow()
    expect(() => parseRemoteUrl('https://user:pass@example.com/a.js')).toThrow()
  })

  it('allows explicit http only when requested', () => {
    expect(parseRemoteUrl('http://example.com/a.js', true).protocol).toBe('http:')
  })
})

describe('isAllowedLatencyUrl', () => {
  it('allows default targets and configured targets only', () => {
    expect(isAllowedLatencyUrl('https://www.google.com/generate_204')).toBe(true)
    expect(
      isAllowedLatencyUrl('https://example.com/ping', [{ url: 'https://example.com/ping' }])
    ).toBe(true)
    expect(isAllowedLatencyUrl('https://evil.example/ping', [])).toBe(false)
    expect(isAllowedLatencyUrl('http://127.0.0.1/', [{ url: 'http://127.0.0.1/' }])).toBe(false)
  })
})
