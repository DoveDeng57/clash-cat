import { EventEmitter } from 'events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  watchers: [] as (EventEmitter & { close: ReturnType<typeof vi.fn> })[],
  workDir: '',
  getAppConfig: vi.fn(),
  getProfileConfig: vi.fn(),
  getRuntimeConfig: vi.fn()
}))

vi.mock('chokidar', () => ({
  default: {
    watch: () => {
      const watcher = Object.assign(new EventEmitter(), { close: vi.fn(async () => {}) })
      h.watchers.push(watcher)
      return watcher
    }
  }
}))
vi.mock('../config', () => ({ getAppConfig: h.getAppConfig, getProfileConfig: h.getProfileConfig }))
vi.mock('../utils/dirs', () => ({
  mihomoWorkDir: () => h.workDir,
  mihomoProfileWorkDir: (id?: string) => path.join(h.workDir, id || 'default')
}))
vi.mock('../window', () => ({
  mainWindow: { isDestroyed: () => false, webContents: { send: vi.fn() } }
}))
vi.mock('./factory', () => ({ getRuntimeConfig: h.getRuntimeConfig }))

let providerFile = ''

beforeEach(() => {
  h.watchers.length = 0
  h.workDir = mkdtempSync(path.join(os.tmpdir(), 'provider-watcher-timeout-test-'))
  providerFile = path.join(h.workDir, 'provider.yaml')
  mkdirSync(h.workDir, { recursive: true })
  writeFileSync(providerFile, 'proxies: []\n')
  h.getAppConfig.mockReset().mockResolvedValue({ diffWorkDir: false })
  h.getProfileConfig.mockReset().mockResolvedValue({ current: 'p1' })
  h.getRuntimeConfig.mockReset().mockResolvedValue({
    'proxy-providers': { Airport: { type: 'file', path: providerFile } }
  })
})

afterEach(async () => {
  const { stopProxyProviderWatcher } = await import('./providerWatcher')
  stopProxyProviderWatcher()
  rmSync(h.workDir, { recursive: true, force: true })
})

describe('providerWatcher readiness', () => {
  it('closes the watcher and resolves when ready/error never fires', async () => {
    const { startProxyProviderWatcher } = await import('./providerWatcher')

    await expect(startProxyProviderWatcher(20)).resolves.toBeUndefined()

    expect(h.watchers).toHaveLength(1)
    expect(h.watchers[0].close).toHaveBeenCalledTimes(1)

    await expect(startProxyProviderWatcher(20)).resolves.toBeUndefined()
    expect(h.watchers).toHaveLength(2)
  })

  it('resolves immediately when ready fires', async () => {
    const { startProxyProviderWatcher } = await import('./providerWatcher')

    const pending = startProxyProviderWatcher(1000)
    await vi.waitFor(() => expect(h.watchers).toHaveLength(1))
    h.watchers[0].emit('ready')

    await expect(pending).resolves.toBeUndefined()
    expect(h.watchers[0].close).not.toHaveBeenCalled()
  })
})
