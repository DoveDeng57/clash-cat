import { describe, expect, it } from 'vitest'
import { parseOverrideUrl } from './override-url'

describe('parseOverrideUrl', () => {
  it('accepts https URLs', () => {
    const parsed = parseOverrideUrl(' https://example.com/override.js ')
    expect(parsed.protocol).toBe('https:')
    expect(parsed.hostname).toBe('example.com')
  })

  it.each([
    'http://example.com/a.js',
    'file:///tmp/a.js',
    'data:text/javascript,1',
    'ftp://x/a.json'
  ])('rejects non-https URL %s', (value) => {
    expect(() => parseOverrideUrl(value)).toThrow('https')
  })

  it.each(['https://user:pass@example.com/a.js', 'https://user@example.com/a.js'])(
    'rejects credentialed URL %s',
    (value) => {
      expect(() => parseOverrideUrl(value)).toThrow('credentials')
    }
  )

  it('rejects malformed URLs', () => {
    expect(() => parseOverrideUrl('not a url')).toThrow('Invalid')
  })

  it.each([
    'https://localhost/a.js',
    'https://sub.localhost/a.js',
    'https://127.0.0.1/a.js',
    'https://10.0.0.1/a.js',
    'https://192.168.1.2/a.js',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/a.js',
    'https://[fe80::1]/a.js'
  ])('rejects private or local host URL %s', (value) => {
    expect(() => parseOverrideUrl(value)).toThrow('private or local host')
  })
})
