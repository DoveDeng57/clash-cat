import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  spawn: vi.fn(),
  unref: vi.fn(),
  once: vi.fn(),
  portable: false,
  openPath: vi.fn(),
  quit: vi.fn(),
  relaunch: vi.fn(),
  execFile: vi.fn(),
  execFileSync: vi.fn(),
  checkAdminPrivileges: vi.fn(),
  getAppConfig: vi.fn(),
  getControledMihomoConfig: vi.fn(),
  existsSync: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  get: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '2.0.0', quit: h.quit, relaunch: h.relaunch },
  shell: { openPath: h.openPath }
}))
vi.mock('child_process', () => ({
  spawn: h.spawn,
  exec: vi.fn(),
  execSync: vi.fn(),
  execFile: h.execFile,
  execFileSync: h.execFileSync
}))
vi.mock('fs', () => ({ existsSync: h.existsSync }))
vi.mock('fs/promises', () => ({ copyFile: vi.fn(), rm: vi.fn(async () => {}), writeFile: vi.fn() }))
vi.mock('os', () => ({ default: { release: () => '10.0.22631' } }))
vi.mock('i18next', () => ({ default: { t: (key: string) => key } }))
vi.mock('../window', () => ({ mainWindow: null }))
vi.mock('../utils/logger', () => ({
  appLogger: { info: h.info, warn: h.warn, error: h.error }
}))
vi.mock('../utils/dirs', () => ({
  dataDir: () => '/updates',
  exeDir: () => '/app',
  exePath: () => '/app/app.exe',
  isPortable: () => h.portable,
  resourcesFilesDir: () => '/resources'
}))
vi.mock('../config', () => ({
  getAppConfig: h.getAppConfig,
  getControledMihomoConfig: h.getControledMihomoConfig
}))
vi.mock('../core/manager', () => ({ checkAdminPrivileges: h.checkAdminPrivileges }))
vi.mock('../utils/chromeRequest', () => ({ get: h.get }))

let autoUpdater: typeof import('./autoUpdater')
const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')
const archDescriptor = Object.getOwnPropertyDescriptor(process, 'arch')

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
}

function setArch(arch: NodeJS.Architecture): void {
  Object.defineProperty(process, 'arch', { value: arch, configurable: true })
}

function installerPath(version: string): string {
  return path.join('/updates', `clash-party-windows-${version}-${process.arch}-setup.exe`)
}

beforeEach(async () => {
  vi.resetModules()
  vi.resetAllMocks()
  setPlatform('win32')
  if (archDescriptor) Object.defineProperty(process, 'arch', archDescriptor)
  h.portable = false
  h.existsSync.mockReturnValue(true)
  h.getAppConfig.mockResolvedValue({})
  h.getControledMihomoConfig.mockResolvedValue({ 'mixed-port': 7890 })
  h.checkAdminPrivileges.mockResolvedValue(true)
  h.spawn.mockReturnValue({ unref: h.unref, once: h.once })
  h.unref.mockReturnValue(undefined)
  h.once.mockReturnValue(undefined)
  h.openPath.mockResolvedValue('')
  h.quit.mockReturnValue(undefined)
  h.relaunch.mockReturnValue(undefined)
  h.execFile.mockImplementation((...args: unknown[]) => {
    const file = args[0] as string
    const callback = args[args.length - 1] as (
      error: Error | null,
      result?: { stdout: string; stderr: string }
    ) => void
    if (file === 'sw_vers') callback(null, { stdout: '14.5\n', stderr: '' })
    else callback(null, { stdout: '', stderr: '' })
  })
  h.info.mockResolvedValue(undefined)
  h.warn.mockResolvedValue(undefined)
  h.error.mockResolvedValue(undefined)
  autoUpdater = await import('./autoUpdater')
})

afterEach(() => {
  if (platformDescriptor) {
    Object.defineProperty(process, 'platform', platformDescriptor)
  }
  if (archDescriptor) Object.defineProperty(process, 'arch', archDescriptor)
})

describe('downloadAndInstallUpdate on Windows', () => {
  it('spawns the installer detached as admin and quits the app', async () => {
    await autoUpdater.downloadAndInstallUpdate('1.2.3')

    expect(h.spawn).toHaveBeenCalledWith(
      installerPath('1.2.3'),
      ['/S', '--updated', '--force-run'],
      {
        detached: true,
        stdio: 'ignore'
      }
    )
    expect(h.unref).toHaveBeenCalledTimes(1)
    expect(h.quit).toHaveBeenCalledTimes(1)
    expect(h.openPath).not.toHaveBeenCalled()
  })

  it('throws when spawn fails and the shell.openPath fallback returns an error', async () => {
    h.spawn.mockImplementation(() => {
      throw new Error('spawn failed')
    })
    h.openPath.mockResolvedValue('Access is denied')

    await expect(autoUpdater.downloadAndInstallUpdate('1.2.3')).rejects.toThrow(
      'Failed to execute installer: spawn failed. Fallback also failed: Access is denied'
    )
    expect(h.openPath).toHaveBeenCalledWith(installerPath('1.2.3'))
    expect(h.quit).not.toHaveBeenCalled()
    expect(h.info).not.toHaveBeenCalledWith('Opened installer with shell.openPath as fallback')
  })
})

describe('downloadAndInstallUpdate on macOS', () => {
  it.each([
    ['10.15.7', 'clash-party-catalina-1.2.3-x64.pkg'],
    ['14.5', 'clash-party-macos-1.2.3-x64.pkg']
  ])('queries sw_vers asynchronously for %s and selects %s', async (version, fileName) => {
    setPlatform('darwin')
    setArch('x64')
    h.execFile.mockImplementation((...args: unknown[]) => {
      const file = args[0] as string
      const callback = args[args.length - 1] as (
        error: Error | null,
        result?: { stdout: string; stderr: string }
      ) => void
      if (file === 'sw_vers') callback(null, { stdout: `${version}\n`, stderr: '' })
      else callback(null, { stdout: '', stderr: '' })
    })

    await autoUpdater.downloadAndInstallUpdate('1.2.3')

    expect(h.execFile.mock.calls[0][0]).toBe('sw_vers')
    expect(h.execFile.mock.calls[0][1]).toEqual(['-productVersion'])
    expect(h.execFile.mock.calls[0][2]).toMatchObject({ encoding: 'utf8', timeout: 5000 })
    expect(h.execFileSync).not.toHaveBeenCalled()
    expect(h.existsSync).toHaveBeenCalledWith(path.join('/updates', fileName))
    const osascriptCall = h.execFile.mock.calls.find(([file]) => file === 'osascript')
    expect(osascriptCall?.[1]).toContain(path.join('/updates', fileName))
    expect(h.relaunch).toHaveBeenCalledTimes(1)
    expect(h.quit).toHaveBeenCalledTimes(1)
    expect(h.get).not.toHaveBeenCalled()
  })

  it('propagates asynchronous sw_vers failures', async () => {
    setPlatform('darwin')
    setArch('x64')
    h.execFile.mockImplementation((...args: unknown[]) => {
      const callback = args[args.length - 1] as (error: Error | null) => void
      callback(new Error('sw_vers unavailable'))
    })

    await expect(autoUpdater.downloadAndInstallUpdate('1.2.3')).rejects.toThrow(
      'sw_vers unavailable'
    )
    expect(h.execFileSync).not.toHaveBeenCalled()
    expect(h.get).not.toHaveBeenCalled()
  })
})

describe('github proxy handling', () => {
  it.each([
    'http://proxy.example',
    'file:///tmp/proxy',
    'ftp://proxy.example',
    'https://user:pass@proxy.example',
    'not-a-url'
  ])('rejects invalid proxy %s in checkUpdate before requesting', async (githubProxy) => {
    h.getAppConfig.mockResolvedValue({ githubProxy })

    await expect(autoUpdater.checkUpdate()).rejects.toThrow()
    expect(h.get).not.toHaveBeenCalled()
  })

  it('rejects an invalid proxy in downloadAndInstallUpdate before any request or file check', async () => {
    h.getAppConfig.mockResolvedValue({ githubProxy: 'http://proxy.example' })

    await expect(autoUpdater.downloadAndInstallUpdate('1.2.3')).rejects.toThrow()
    expect(h.get).not.toHaveBeenCalled()
    expect(h.existsSync).not.toHaveBeenCalled()
  })

  it('builds a validated proxied URL for checkUpdate', async () => {
    h.getAppConfig.mockResolvedValue({ githubProxy: 'https://proxy.example/base/' })
    h.get.mockResolvedValue({ status: 200, data: 'version: 2.1.0' })

    await expect(autoUpdater.checkUpdate()).resolves.toMatchObject({ version: '2.1.0' })
    expect(h.get).toHaveBeenCalledWith(
      'https://proxy.example/base/https://github.com/mihomo-party-org/mihomo-party/releases/latest/download/latest.yml',
      expect.objectContaining({ responseType: 'text' })
    )
  })
})

describe('downloadAndInstallUpdate portable on Windows', () => {
  it('spawns a detached cmd wrapper with a fixed encoded PowerShell helper', async () => {
    h.portable = true

    await autoUpdater.downloadAndInstallUpdate('1.2.3')

    expect(h.spawn).toHaveBeenCalledTimes(1)
    const [command, args, options] = h.spawn.mock.calls[0] as [
      string,
      string[],
      { detached: boolean; stdio: string; windowsHide: boolean; env: Record<string, string> }
    ]
    expect(command).toBe('cmd.exe')
    expect(args.slice(0, 3)).toEqual(['/d', '/s', '/c'])
    expect(args[3]).toMatch(
      /^powershell\.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand [A-Za-z0-9+/=]+$/
    )
    const encodedScript = args[3].slice(args[3].lastIndexOf(' ') + 1)
    expect(Buffer.from(encodedScript, 'base64').toString('utf16le')).toBe(
      autoUpdater.buildPortableUpdatePowerShellScript()
    )
    expect(args[3]).not.toContain('/app')
    expect(args[3]).not.toContain('/updates')
    expect(options).toMatchObject({ detached: true, stdio: 'ignore', windowsHide: true })
    expect(options.env).toMatchObject({
      CLASH_UPDATE_SEVEN_ZIP: path.join('/updates', '7za.exe'),
      CLASH_UPDATE_TARGET_DIR: '/app',
      CLASH_UPDATE_ARCHIVE: path.join(
        '/updates',
        `clash-party-windows-1.2.3-${process.arch}-portable.7z`
      ),
      CLASH_UPDATE_APP_PATH: '/app/app.exe'
    })
    expect(h.once).toHaveBeenCalledWith('error', expect.any(Function))
    expect(h.unref).toHaveBeenCalledTimes(1)
    expect(h.quit).toHaveBeenCalledTimes(1)
  })
})

describe('system command builders', () => {
  it('keeps portable update paths out of the PowerShell command text', () => {
    const script = autoUpdater.buildPortableUpdatePowerShellScript()

    expect(script).toContain('$env:CLASH_UPDATE_SEVEN_ZIP')
    expect(script).toContain('$env:CLASH_UPDATE_TARGET_DIR')
    expect(script).toContain('$env:CLASH_UPDATE_ARCHIVE')
    expect(script).toContain('$env:CLASH_UPDATE_APP_PATH')
    expect(script).toContain('Start-Sleep -Seconds 2')
    expect(script).toContain('if ($LASTEXITCODE -ne 0)')
    expect(script).not.toContain('cmd.exe')
  })

  it('builds a parameterized PowerShell elevation script', () => {
    const command = autoUpdater.buildWindowsElevatedInstallerCommand(
      String.raw`C:\Program Files\O'Brien $app\100%^"x"\setup.exe`,
      ['/S', "arg's", '$value']
    )

    expect(command).toBe(
      String.raw`Start-Process -FilePath 'C:\Program Files\O''Brien $app\100%^"x"\setup.exe' -ArgumentList @('/S', 'arg''s', '$value') -Verb RunAs -WindowStyle Hidden`
    )
  })

  it('passes the pkg path to osascript via argv instead of interpolating it', () => {
    const pkgPath = String.raw`/Users/O'Brien/My App $x/update.pkg`
    const args = autoUpdater.buildPkgInstallArgs(pkgPath)

    expect(args[0]).toBe('-e')
    expect(args[1]).toContain('on run argv')
    expect(args[1]).toContain('item 1 of argv')
    expect(args[1]).toContain('quoted form of pkgPath')
    expect(args[1]).toContain('with administrator privileges')
    expect(args.slice(2)).toEqual(['--', pkgPath])
  })
})
