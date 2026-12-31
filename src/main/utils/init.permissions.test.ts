import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  existsSync: vi.fn(),
  stat: vi.fn(),
  execFile: vi.fn(),
  dataDir: vi.fn()
}))

vi.mock('child_process', () => ({ execFile: h.execFile }))
vi.mock('fs', () => ({ existsSync: h.existsSync }))
vi.mock('fs/promises', () => ({ stat: h.stat }))
vi.mock('electron', () => ({
  app: { isReady: () => false, getLocale: () => 'en-US' },
  dialog: { showErrorBox: vi.fn(), showMessageBox: vi.fn() }
}))
vi.mock('../resolve/server', () => ({}))
vi.mock('../sys/sysproxy', () => ({}))
vi.mock('../sys/autoRun', () => ({}))
vi.mock('../config', () => ({}))
vi.mock('../sys/ssid', () => ({}))
vi.mock('../sys/resume', () => ({}))
vi.mock('./dirs', () => ({ dataDir: h.dataDir }))
vi.mock('./logger', () => ({}))
vi.mock('./safeFile', () => ({}))

const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')
const getuidDescriptor = Object.getOwnPropertyDescriptor(process, 'getuid')
const originalUser = process.env.USER
const originalLogname = process.env.LOGNAME
const dataDirPath = '/Users/alice/Library/Application Support/Clash Party'

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
}

function setUid(uid: number): void {
  Object.defineProperty(process, 'getuid', { value: () => uid, configurable: true })
}

beforeEach(() => {
  vi.resetAllMocks()
  setPlatform('darwin')
  setUid(501)
  process.env.USER = 'alice'
  delete process.env.LOGNAME
  h.dataDir.mockReturnValue(dataDirPath)
  h.existsSync.mockReturnValue(true)
  h.stat.mockResolvedValue({ uid: 0 })
  h.execFile.mockImplementation((...args: unknown[]) => {
    const callback = args[args.length - 1] as (error: Error | null) => void
    callback(null)
  })
})

afterEach(() => {
  if (platformDescriptor) Object.defineProperty(process, 'platform', platformDescriptor)
  if (getuidDescriptor) Object.defineProperty(process, 'getuid', getuidDescriptor)
  else delete (process as { getuid?: unknown }).getuid
  if (originalUser === undefined) delete process.env.USER
  else process.env.USER = originalUser
  if (originalLogname === undefined) delete process.env.LOGNAME
  else process.env.LOGNAME = originalLogname
})

describe('fixDataDirPermissions', () => {
  it('runs chown and chmod with argument arrays and no shell interpolation', async () => {
    const { fixDataDirPermissions } = await import('./init')

    await fixDataDirPermissions()

    expect(h.execFile).toHaveBeenNthCalledWith(
      1,
      'chown',
      ['-R', 'alice:staff', dataDirPath],
      expect.objectContaining({ timeout: 10000 }),
      expect.any(Function)
    )
    expect(h.execFile).toHaveBeenNthCalledWith(
      2,
      'chmod',
      ['-R', 'u+rwX', dataDirPath],
      expect.objectContaining({ timeout: 10000 }),
      expect.any(Function)
    )
  })

  it.each(['alice"; rm -rf /', '-alice', 'alice staff', 'alice$(whoami)', ''])(
    'skips commands for invalid username %j',
    async (username) => {
      process.env.USER = username
      delete process.env.LOGNAME
      const { fixDataDirPermissions } = await import('./init')

      await fixDataDirPermissions()

      expect(h.execFile).not.toHaveBeenCalled()
    }
  )

  it('falls back to LOGNAME when USER is empty', async () => {
    delete process.env.USER
    process.env.LOGNAME = 'bob'
    const { fixDataDirPermissions } = await import('./init')

    await fixDataDirPermissions()

    expect(h.execFile).toHaveBeenCalledWith(
      'chown',
      ['-R', 'bob:staff', dataDirPath],
      expect.any(Object),
      expect.any(Function)
    )
  })

  it('does nothing when already running as uid 0 or outside macOS', async () => {
    const { fixDataDirPermissions } = await import('./init')
    setUid(0)
    await fixDataDirPermissions()
    expect(h.execFile).not.toHaveBeenCalled()

    h.existsSync.mockClear()
    setUid(501)
    setPlatform('linux')
    await fixDataDirPermissions()
    expect(h.existsSync).not.toHaveBeenCalled()
    expect(h.execFile).not.toHaveBeenCalled()
  })

  it('ignores missing directories and command failures', async () => {
    const { fixDataDirPermissions } = await import('./init')
    h.existsSync.mockReturnValueOnce(false)
    await fixDataDirPermissions()
    expect(h.execFile).not.toHaveBeenCalled()

    h.execFile.mockImplementation((...args: unknown[]) => {
      const callback = args[args.length - 1] as (error: Error | null) => void
      callback(new Error('chown failed'))
    })
    await expect(fixDataDirPermissions()).resolves.toBeUndefined()
  })
})
