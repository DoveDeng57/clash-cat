import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { SortableContext } from '@dnd-kit/sortable'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as chromeRequest from '../utils/chromeRequest'
import { getControledMihomoConfig } from './controledMihomo'
import {
  addOverrideItem,
  createOverride,
  getOverride,
  getOverrideConfig,
  getOverrideItem,
  removeOverrideItem,
  setOverride,
  setOverrideConfig,
  updateOverrideItem
} from './override'

void React

let testDir = ''

vi.mock('../utils/dirs', () => ({
  dataDir: () => testDir,
  overrideConfigPath: () => join(testDir, 'override.yaml'),
  overridePath: (id: string, ext: string) => join(testDir, `${id}.${ext}`)
}))
vi.mock('../utils/chromeRequest', () => ({ get: vi.fn() }))
vi.mock('./controledMihomo', () => ({ getControledMihomoConfig: vi.fn() }))

beforeEach(() => {
  testDir = mkdtempSync(join(tmpdir(), 'clash-party-override-test-'))
})

afterEach(() => {
  rmSync(testDir, { recursive: true, force: true })
})

function writeConfig(id: string): void {
  writeFileSync(
    join(testDir, 'override.yaml'),
    `items:\n  - id: ${id}\n    name: Existing override\n    type: local\n    ext: js\n    updated: 0\n`
  )
}

describe('legacy numeric override IDs', () => {
  it.each([
    ['.inf', 'Infinity'],
    ['-.inf', '-Infinity'],
    ['.nan', 'NaN'],
    ['123456', '123456'],
    ['19e86409178', 'Infinity'],
    ['"19e86409178"', '19e86409178']
  ])('keeps %s usable after JSON transport', async (yamlId, expectedId) => {
    writeConfig(yamlId)
    const config = await getOverrideConfig(true)
    // SortableContext probes object IDs with `in`; null would throw here.
    const parsed = JSON.parse(JSON.stringify(config)) as { items: Array<{ id: string }> }
    const ids = parsed.items.map((item) => item.id)
    expect(() =>
      renderToString(<SortableContext items={ids}>{null}</SortableContext>)
    ).not.toThrow()
    expect(config.items[0].id).toBe(expectedId)
    expect((await getOverrideItem(expectedId))?.name).toBe('Existing override')
  })

  it('matches and persists the same ID during a queued update', async () => {
    writeConfig('.inf')
    const { items } = await getOverrideConfig(true)
    await updateOverrideItem({ ...items[0], global: true })
    const saved = await getOverrideConfig(true)
    expect(saved.items).toEqual([{ ...items[0], global: true }])
    expect(readFileSync(join(testDir, 'override.yaml'), 'utf8')).toContain('id: Infinity')
  })

  it('preserves access to the existing override file', async () => {
    writeConfig('.inf')
    writeFileSync(join(testDir, 'Infinity.js'), 'function main(config) { return config }')
    const { items } = await getOverrideConfig(true)
    expect(await getOverride(items[0].id, items[0].ext)).toContain('function main')
  })

  it('normalizes IDs before the setter JSON clone', async () => {
    writeConfig('.inf')
    const { items } = await getOverrideConfig(true)
    await setOverrideConfig({ items: [{ ...items[0], id: Infinity as unknown as string }] })
    expect((await getOverrideConfig(true)).items[0].id).toBe('Infinity')
  })
})

describe('override path and identity guards', () => {
  it('rejects path traversal identifiers and invalid extensions', async () => {
    await expect(createOverride({ id: '../config', type: 'local', file: 'x' })).rejects.toThrow(
      /Invalid override ID/
    )
    await expect(getOverride('../config', 'yaml')).rejects.toThrow(/Invalid override ID/)
    await expect(setOverride('../config', 'yaml', 'x')).rejects.toThrow(/Invalid override ID/)
    await expect(removeOverrideItem('../config')).rejects.toThrow(/Invalid override ID/)
    await expect(
      createOverride({ id: 'ok', type: 'local', ext: 'txt' as 'js', file: 'x' })
    ).rejects.toThrow(/Invalid override extension/)
    await expect(
      createOverride({ id: 'ok', type: 'unknown' as 'local', file: 'x' })
    ).rejects.toThrow(/Invalid override type/)
    await expect(setOverride('ok', 'log' as 'yaml', 'x')).rejects.toThrow(
      /Invalid override extension/
    )
  })

  it('rejects symlinks escaping dataDir', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'clash-party-override-outside-'))
    try {
      const target = join(outside, 'secret.js')
      writeFileSync(target, 'secret')
      try {
        symlinkSync(target, join(testDir, 'escape.js'), 'file')
      } catch {
        return
      }
      await expect(getOverride('escape', 'js')).rejects.toThrow(/outside the allowed directory/)
      await expect(setOverride('escape', 'js', 'changed')).rejects.toThrow(
        /outside the allowed directory/
      )
      expect(readFileSync(target, 'utf8')).toBe('secret')
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('removes a valid override config entry and file', async () => {
    await setOverrideConfig({
      items: [
        { id: 'remove-me', name: 'Remove', type: 'local', ext: 'js', global: false, updated: 0 }
      ]
    })
    writeFileSync(join(testDir, 'remove-me.js'), 'content')
    await removeOverrideItem('remove-me')
    expect((await getOverrideConfig(true)).items).toEqual([])
    expect(readFileSync(join(testDir, 'override.yaml'), 'utf8')).not.toContain('remove-me')
  })
})

describe('remote override update validation', () => {
  const remoteItem: IOverrideItem = {
    id: 'remote-update',
    name: 'Remote',
    type: 'remote',
    ext: 'js',
    url: 'https://example.com/override.js',
    global: false,
    updated: 0
  }

  beforeEach(async () => {
    writeFileSync(join(testDir, 'override.yaml'), 'items: []\n')
    await setOverrideConfig({ items: [remoteItem] })
  })

  it.each([
    'http://example.com/override.js',
    'file:///etc/passwd',
    'data:text/javascript,alert(1)',
    'ftp://example.com/override.js',
    'javascript:alert(1)',
    'https://user:pass@example.com/override.js',
    'https://127.0.0.1/override.js',
    'https://localhost/override.js',
    ''
  ])('rejects unsafe URL %s without modifying the saved item', async (candidate) => {
    await expect(updateOverrideItem({ ...remoteItem, url: candidate })).rejects.toThrow()
    expect((await getOverrideConfig(true)).items).toEqual([remoteItem])
  })

  it('rejects changing type or extension', async () => {
    await expect(updateOverrideItem({ ...remoteItem, type: 'local' })).rejects.toThrow(
      /type cannot be changed/
    )
    await expect(updateOverrideItem({ ...remoteItem, ext: 'yaml' })).rejects.toThrow(
      /extension cannot be changed/
    )
    expect((await getOverrideConfig(true)).items).toEqual([remoteItem])
  })

  it('accepts valid https updates and normalizes the URL', async () => {
    await updateOverrideItem({
      ...remoteItem,
      name: 'Updated',
      url: ' https://example.com/new.js '
    })
    const [saved] = (await getOverrideConfig(true)).items
    expect(saved.name).toBe('Updated')
    expect(saved.url).toBe('https://example.com/new.js')
  })

  it('rejects URLs on local overrides', async () => {
    const localItem: IOverrideItem = {
      id: 'local-update',
      name: 'Local',
      type: 'local',
      ext: 'js',
      global: false,
      updated: 0
    }
    await setOverrideConfig({ items: [localItem] })
    await expect(
      updateOverrideItem({ ...localItem, url: 'https://example.com/evil.js' })
    ).rejects.toThrow(/must not have a URL/)
    await updateOverrideItem({ ...localItem, global: true })
    expect((await getOverrideConfig(true)).items[0]).toMatchObject({
      id: 'local-update',
      global: true
    })
  })
})

describe('remote override download (#431)', () => {
  const get = vi.mocked(chromeRequest.get)
  const url = 'https://raw.githubusercontent.com/example/override.js'

  beforeEach(async () => {
    writeFileSync(join(testDir, 'override.yaml'), 'items: []\n')
    await getOverrideConfig(true)
    get.mockReset()
    vi.mocked(getControledMihomoConfig).mockResolvedValue({ 'mixed-port': 7890 })
  })

  const response = (
    status: number,
    data = '',
    headers: Record<string, string> = {}
  ): chromeRequest.Response => ({
    status,
    statusText: '',
    url,
    data,
    headers
  })
  const ok = response(200, 'function main(config) { return config }')

  it('downloads through the local proxy first', async () => {
    get.mockResolvedValue(ok)

    await addOverrideItem({ id: 'remote', type: 'remote', ext: 'js', url })

    expect(get).toHaveBeenCalledOnce()
    expect(get.mock.calls[0][1]?.proxy).toEqual({ protocol: 'http', host: '127.0.0.1', port: 7890 })
    expect(await getOverride('remote', 'js')).toBe(ok.data)
  })

  it('downloads directly when the core is not running', async () => {
    get
      .mockRejectedValueOnce(new Error('net::ERR_PROXY_CONNECTION_FAILED'))
      .mockResolvedValueOnce(ok)

    await addOverrideItem({ id: 'remote', type: 'remote', ext: 'js', url })

    expect(get).toHaveBeenCalledTimes(2)
    expect(get.mock.calls[1][1]?.proxy).toBe(false)
    expect(await getOverride('remote', 'js')).toBe(ok.data)
  })

  it('downloads directly when the selected node fails', async () => {
    get.mockResolvedValueOnce(response(502)).mockResolvedValueOnce(ok)

    await addOverrideItem({ id: 'remote', type: 'remote', ext: 'js', url })

    expect(get.mock.calls[1][1]?.proxy).toBe(false)
    expect(await getOverride('remote', 'js')).toBe(ok.data)
  })

  it('does not retry an address that does not exist', async () => {
    get.mockResolvedValue(response(404, 'Not Found'))

    await expect(addOverrideItem({ id: 'remote', type: 'remote', ext: 'js', url })).rejects.toThrow(
      'status 404'
    )
    expect(get).toHaveBeenCalledOnce()
  })

  it('reports the proxy error when the direct download fails too', async () => {
    get
      .mockRejectedValueOnce(new Error('net::ERR_PROXY_CONNECTION_FAILED'))
      .mockRejectedValueOnce(new Error('net::ERR_CONNECTION_TIMED_OUT'))

    await expect(addOverrideItem({ id: 'remote', type: 'remote', ext: 'js', url })).rejects.toThrow(
      'ERR_PROXY_CONNECTION_FAILED'
    )
  })

  it.each([
    'http://example.com/override.js',
    'file:///tmp/override.js',
    'data:text/javascript,main=()=>{}',
    'ftp://example.com/override.js',
    'javascript:alert(1)',
    'https://user:pass@example.com/override.js',
    'https://127.0.0.1/override.js',
    'https://localhost/override.js'
  ])('rejects unsafe remote override URL %s without requesting it', async (candidate) => {
    await expect(
      addOverrideItem({ id: 'remote', type: 'remote', ext: 'js', url: candidate })
    ).rejects.toThrow()
    expect(get).not.toHaveBeenCalled()
  })

  it('rejects over-sized remote overrides by content-length and body size', async () => {
    get.mockResolvedValueOnce(
      response(200, 'small', { 'content-length': String(5 * 1024 * 1024 + 1) })
    )
    await expect(addOverrideItem({ id: 'remote', type: 'remote', ext: 'js', url })).rejects.toThrow(
      'maximum size'
    )
    expect(get).toHaveBeenCalledTimes(1)

    get.mockReset().mockResolvedValueOnce(response(200, 'x'.repeat(5 * 1024 * 1024 + 1)))
    await expect(
      addOverrideItem({ id: 'remote2', type: 'remote', ext: 'js', url })
    ).rejects.toThrow('maximum size')
    expect(get).toHaveBeenCalledTimes(1)
  })
})
