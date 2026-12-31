import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getAppConfig: vi.fn(),
  getOverrideItem: vi.fn(),
  getOverride: vi.fn(),
  addOverrideItem: vi.fn(),
  removeOverrideItem: vi.fn(),
  error: vi.fn()
}))

vi.mock('../utils/logger', () => ({
  overrideLogger: { error: mocks.error }
}))
vi.mock('./app', () => ({
  getAppConfig: mocks.getAppConfig
}))
vi.mock('./override', () => ({
  getOverrideItem: mocks.getOverrideItem,
  getOverride: mocks.getOverride,
  addOverrideItem: mocks.addOverrideItem,
  removeOverrideItem: mocks.removeOverrideItem
}))

import {
  createSmartOverride,
  generateSmartOverrideTemplate,
  normalizeSmartCollectorSize
} from './smartOverride'

function runTemplate(script: string, config: unknown): Record<string, unknown> {
  const runner = new Function('config', `${script}\nreturn main(config)`) as (
    input: unknown
  ) => Record<string, unknown>
  return runner(config)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getOverrideItem.mockResolvedValue(undefined)
  mocks.getOverride.mockResolvedValue(undefined)
})

describe('smart override template', () => {
  it('normalizes collector size to a bounded integer', () => {
    expect(normalizeSmartCollectorSize(250)).toBe(250)
    expect(normalizeSmartCollectorSize(0)).toBe(1)
    expect(normalizeSmartCollectorSize(-5)).toBe(1)
    expect(normalizeSmartCollectorSize(10001)).toBe(10000)
    expect(normalizeSmartCollectorSize(12.5)).toBe(100)
    expect(normalizeSmartCollectorSize(Number.NaN)).toBe(100)
    expect(normalizeSmartCollectorSize(Number.POSITIVE_INFINITY)).toBe(100)
    expect(normalizeSmartCollectorSize('10')).toBe(100)
    expect(normalizeSmartCollectorSize(undefined)).toBe(100)
  })

  it('converts url-test/load-balance groups and resolves rename conflicts', () => {
    const script = generateSmartOverrideTemplate(false, true, 250)
    const config = {
      profile: {},
      'proxy-groups': [
        {
          name: 'Auto',
          type: 'url-test',
          'expected-status': 200,
          expected_status: 200,
          strategy: 'round-robin',
          url: 'http://example.com',
          interval: 300,
          tolerance: 50,
          lazy: true,
          proxies: ['p1']
        },
        {
          name: 'Balance',
          type: 'load-balance',
          strategy: 'consistent-hashing',
          proxies: ['Auto', 'p2']
        },
        { name: 'Auto(Smart Group)', type: 'select', proxies: ['DIRECT'] }
      ],
      proxies: [{ name: 'p1' }, { name: 'p2' }],
      rules: [
        'DOMAIN,a.com,Auto',
        'DOMAIN,b.com,Balance',
        'MATCH,Auto',
        { type: 'DOMAIN', payload: 'c.com', target: 'Auto' }
      ],
      mode: 'Auto'
    }

    const result = runTemplate(script, config)
    const groups = result['proxy-groups'] as Array<Record<string, unknown>>
    const auto = groups.find((group) => group.name === 'Auto(Smart Group) (2)')!
    const balance = groups.find((group) => group.name === 'Balance(Smart Group)')!
    const existing = groups.find((group) => group.name === 'Auto(Smart Group)')!

    expect(result.profile).toEqual({ 'smart-collector-size': 250 })
    expect(existing.proxies).toEqual(['DIRECT'])
    for (const group of [auto, balance]) {
      expect(group.type).toBe('smart')
      expect(group.uselightgbm).toBe(false)
      expect(group.collectdata).toBe(true)
      for (const field of [
        'expected-status',
        'expected_status',
        'strategy',
        'url',
        'interval',
        'tolerance',
        'lazy'
      ]) {
        expect(group).not.toHaveProperty(field)
      }
    }
    expect(auto.proxies).toEqual(['p1'])
    expect(balance.proxies).toEqual(['Auto(Smart Group) (2)', 'p2'])
    expect(result.rules).toEqual([
      'DOMAIN,a.com,Auto(Smart Group) (2)',
      'DOMAIN,b.com,Balance(Smart Group)',
      'MATCH,Auto(Smart Group) (2)',
      { type: 'DOMAIN', payload: 'c.com', target: 'Auto(Smart Group) (2)' }
    ])
    expect(result.mode).toBe('Auto(Smart Group) (2)')
  })

  it('creates a unique Smart Group when the default name is already taken', () => {
    const script = generateSmartOverrideTemplate(true, false, 100)
    const config = {
      profile: {},
      'proxy-groups': [{ name: 'Smart Group', type: 'select', proxies: ['DIRECT'] }],
      proxies: [{ name: 'p1' }],
      rules: ['MATCH,Smart Group']
    }

    const result = runTemplate(script, config)
    const groups = result['proxy-groups'] as Array<Record<string, unknown>>
    const created = groups[0]
    expect(created.name).toBe('Smart Group (2)')
    expect(created.type).toBe('smart')
    expect(created.uselightgbm).toBe(true)
    expect(created.collectdata).toBe(false)
    expect(created.proxies).toEqual(['p1'])
    expect(result.rules).toEqual(['MATCH,Smart Group (2)'])
  })

  it('updates nested logical rule targets when renaming url-test groups', () => {
    const script = generateSmartOverrideTemplate(false, false, 100)
    const config = {
      profile: {},
      'proxy-groups': [
        { name: 'Auto', type: 'url-test', proxies: ['p1'] },
        { name: 'Balance', type: 'load-balance', proxies: ['p1'] }
      ],
      proxies: [{ name: 'p1' }],
      rules: [
        'AND,((DOMAIN,a.com),(NETWORK,UDP)),Auto',
        'OR,((DOMAIN,b.com),(DOMAIN,c.com)),Balance,no-resolve',
        'NOT,((DOMAIN,d.com)),Auto',
        'MATCH,Auto',
        'AND,((DOMAIN,unclosed.com),Auto'
      ]
    }

    const result = runTemplate(script, config)

    expect(result.rules).toEqual([
      'AND,((DOMAIN,a.com),(NETWORK,UDP)),Auto(Smart Group)',
      'OR,((DOMAIN,b.com),(DOMAIN,c.com)),Balance(Smart Group),no-resolve',
      'NOT,((DOMAIN,d.com)),Auto(Smart Group)',
      'MATCH,Auto(Smart Group)',
      'AND,((DOMAIN,unclosed.com),Auto'
    ])
  })

  it('updates nested logical rule targets when creating a Smart Group', () => {
    const script = generateSmartOverrideTemplate(false, false, 100)
    const config = {
      profile: {},
      'proxy-groups': [{ name: 'Proxy', type: 'select', proxies: ['DIRECT', 'p1'] }],
      proxies: [{ name: 'p1' }],
      rules: [
        'AND,((DOMAIN,a.com),(NETWORK,UDP)),Proxy',
        'OR,((DOMAIN,b.com),(DOMAIN,c.com)),Proxy,no-resolve',
        'NOT,((DOMAIN,d.com)),Proxy',
        'DOMAIN,e.com,DIRECT',
        'MATCH,Proxy'
      ]
    }

    const result = runTemplate(script, config)

    expect(result.rules).toEqual([
      'AND,((DOMAIN,a.com),(NETWORK,UDP)),Smart Group',
      'OR,((DOMAIN,b.com),(DOMAIN,c.com)),Smart Group,no-resolve',
      'NOT,((DOMAIN,d.com)),Smart Group',
      'DOMAIN,e.com,DIRECT',
      'MATCH,Smart Group'
    ])
  })
})

describe('createSmartOverride', () => {
  it('injects sanitized parameters and omits console.log noise', async () => {
    mocks.getAppConfig.mockResolvedValue({
      smartCoreUseLightGBM: 'malicious; throw new Error("pwned")',
      smartCoreCollectData: true,
      smartCollectorSize: 999999
    })

    await createSmartOverride()

    expect(mocks.addOverrideItem).toHaveBeenCalledTimes(1)
    const item = mocks.addOverrideItem.mock.calls[0][0] as { file: string }
    expect(item.file).toContain('group.uselightgbm = true')
    expect(item.file).toContain('group.collectdata = true')
    expect(item.file).toContain("config.profile['smart-collector-size'] = 10000")
    expect(item.file).not.toContain('malicious')
    expect(item.file).not.toContain('console.log')
    expect(item.file).toContain('console.error')
  })

  it('falls back invalid collector sizes to the default', async () => {
    mocks.getAppConfig.mockResolvedValue({
      smartCoreUseLightGBM: false,
      smartCoreCollectData: false,
      smartCollectorSize: 'invalid'
    })

    await createSmartOverride()

    const item = mocks.addOverrideItem.mock.calls[0][0] as { file: string }
    expect(item.file).toContain("config.profile['smart-collector-size'] = 100")
    expect(item.file).toContain('group.uselightgbm = false')
  })
})
