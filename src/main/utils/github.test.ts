import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { gzipSync } from 'zlib'
import AdmZip from 'adm-zip'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let testDir = ''

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  stopCore: vi.fn(),
  getAppConfig: vi.fn()
}))

vi.mock('./chromeRequest', () => ({ get: mocks.get }))
vi.mock('../core/manager', () => ({ stopCore: mocks.stopCore }))
vi.mock('../config', () => ({ getAppConfig: mocks.getAppConfig }))
vi.mock('./dirs', () => ({
  specificCoreDir: () => join(testDir, 'data', 'cores'),
  mihomoCoreDir: () => join(testDir, 'bundle', 'sidecar')
}))
vi.mock('./logger', () => ({
  createLogger: () => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() })
}))

const isWin = process.platform === 'win32'
const coreFile = `mihomo-specific${isWin ? '.exe' : ''}`

function archive(content: string): Buffer {
  if (!isWin) return gzipSync(Buffer.from(content))
  const zip = new AdmZip()
  zip.addFile(`mihomo-windows-amd64-compatible.exe`, Buffer.from(content))
  return zip.toBuffer()
}

beforeEach(() => {
  testDir = mkdtempSync(join(tmpdir(), 'mihomo-party-github-test-'))
  // the bundled sidecar is read-only for the user (root-owned app bundle on macOS/Linux)
  const bundle = join(testDir, 'bundle', 'sidecar')
  mkdirSync(bundle, { recursive: true })
  chmodSync(bundle, 0o555)
  vi.clearAllMocks()
  mocks.getAppConfig.mockResolvedValue({ githubProxy: 'direct' })
  mocks.stopCore.mockResolvedValue(undefined)
})

afterEach(() => {
  chmodSync(join(testDir, 'bundle', 'sidecar'), 0o755)
  rmSync(testDir, { recursive: true, force: true })
})

describe('installMihomoCore (#1269)', () => {
  it('installs into the user data directory even though the bundled sidecar is read-only', async () => {
    mocks.get.mockResolvedValue({ status: 200, data: archive('core v1.19.24') })
    const { installMihomoCore } = await import('./github')

    await installMihomoCore('v1.19.24')

    const coreDir = join(testDir, 'data', 'cores')
    expect(readFileSync(join(coreDir, coreFile), 'utf8')).toBe('core v1.19.24')
    // the downloaded archive is removed afterwards
    expect(readdirSync(coreDir)).toEqual([coreFile])
    expect(readdirSync(join(testDir, 'bundle', 'sidecar'))).toEqual([])
    expect(mocks.stopCore).not.toHaveBeenCalled()
  })

  it('stops the running core before replacing an installed one', async () => {
    mocks.get.mockResolvedValue({ status: 200, data: archive('core v1.19.24') })
    const { installMihomoCore } = await import('./github')
    await installMihomoCore('v1.19.24')

    mocks.get.mockResolvedValue({ status: 200, data: archive('core v1.19.25') })
    await installMihomoCore('v1.19.25')

    expect(mocks.stopCore).toHaveBeenCalledWith(true)
    expect(readFileSync(join(testDir, 'data', 'cores', coreFile), 'utf8')).toBe('core v1.19.25')
  })

  it('leaves no archive behind when the download fails', async () => {
    mocks.get.mockResolvedValue({ status: 404, statusText: 'Not Found', data: Buffer.alloc(0) })
    const { installMihomoCore } = await import('./github')

    await expect(installMihomoCore('v0.0.0')).rejects.toThrow('HTTP 404')
    expect(existsSync(join(testDir, 'data', 'cores', `temp-core.${isWin ? 'zip' : 'gz'}`))).toBe(
      false
    )
    expect(readdirSync(join(testDir, 'data', 'cores'))).toEqual([])
  })

  it('serializes concurrent installs for the same target', async () => {
    let resolveFirst: ((value: unknown) => void) | undefined
    const first = new Promise((resolve) => {
      resolveFirst = resolve
    })
    mocks.get.mockReturnValueOnce(first).mockResolvedValueOnce({
      status: 200,
      data: archive('core v2')
    })
    const { installMihomoCore } = await import('./github')

    const firstInstall = installMihomoCore('v1.0.0')
    const secondInstall = installMihomoCore('v2.0.0')
    await new Promise((resolve) => setImmediate(resolve))

    expect(mocks.get).toHaveBeenCalledTimes(1)

    resolveFirst?.({ status: 200, data: archive('core v1') })
    await Promise.all([firstInstall, secondInstall])

    expect(mocks.get).toHaveBeenCalledTimes(2)
    expect(mocks.stopCore).toHaveBeenCalledWith(true)
    expect(readFileSync(join(testDir, 'data', 'cores', coreFile), 'utf8')).toBe('core v2')
    expect(readdirSync(join(testDir, 'data', 'cores'))).toEqual([coreFile])
  })
})

describe('github proxy validation', () => {
  it.each([
    ['http://proxy.example'],
    ['file:///tmp/proxy'],
    ['ftp://proxy.example'],
    ['https://user:pass@proxy.example'],
    ['not-a-url']
  ])('rejects invalid proxy %s', async (githubProxy) => {
    mocks.getAppConfig.mockResolvedValue({ githubProxy })
    const { downloadGitHubAsset } = await import('./github')

    await expect(
      downloadGitHubAsset('https://github.com/file.zip', join(testDir, 'file.zip'))
    ).rejects.toThrow()
    expect(mocks.get).not.toHaveBeenCalled()
  })

  it('builds proxied URLs with URL and normalizes the base path', async () => {
    mocks.getAppConfig.mockResolvedValue({ githubProxy: 'https://proxy.example/base/' })
    mocks.get.mockResolvedValue({ status: 200, data: Buffer.from('ok') })
    const { downloadGitHubAsset } = await import('./github')

    await downloadGitHubAsset('https://github.com/file.zip', join(testDir, 'file.zip'))

    expect(mocks.get).toHaveBeenCalledWith(
      'https://proxy.example/base/https://github.com/file.zip',
      expect.objectContaining({ responseType: 'arraybuffer' })
    )
  })
})

describe('platform asset mapping', () => {
  it.each([
    ['linux', 'ia32', 'mihomo-linux-386'],
    ['linux', 'armv6', 'mihomo-linux-armv6'],
    ['linux', 'armv7', 'mihomo-linux-armv7'],
    ['linux', 'arm64', 'mihomo-linux-arm64'],
    ['linux', 'x64', 'mihomo-linux-amd64-compatible'],
    ['win32', 'ia32', 'mihomo-windows-386'],
    ['win32', 'x64', 'mihomo-windows-amd64-compatible'],
    ['win32', 'arm64', 'mihomo-windows-arm64'],
    ['darwin', 'x64', 'mihomo-darwin-amd64-compatible'],
    ['darwin', 'arm64', 'mihomo-darwin-arm64']
  ])('maps %s-%s to %s', async (plat, arch, expected) => {
    const { getMihomoCoreAssetName } = await import('./github')

    expect(getMihomoCoreAssetName(plat, arch)).toBe(expected)
  })

  it('throws a clear error for unknown platforms', async () => {
    const { getMihomoCoreAssetName } = await import('./github')

    expect(() => getMihomoCoreAssetName('freebsd', 'x64')).toThrow('Unsupported platform')
  })
})
