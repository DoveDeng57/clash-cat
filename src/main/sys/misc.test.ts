import { mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  showOpenDialog: vi.fn(),
  openPath: vi.fn(),
  createFromPath: vi.fn(() => ({ isEmpty: () => true, toDataURL: () => '' }))
}))

let root = ''

vi.mock('../utils/dirs', () => ({
  dataDir: () => root,
  exePath: () => '',
  mihomoCorePath: () => '',
  overridePath: (id: string, ext: string) => path.join(root, 'override', `${id}.${ext}`),
  profilePath: (id: string) => path.join(root, 'profiles', `${id}.yaml`),
  resourcesDir: () => ''
}))
vi.mock('../utils/resetData', () => ({ requestDataReset: vi.fn() }))
vi.mock('../core/admin', () => ({ checkAdminPrivileges: vi.fn() }))
vi.mock('electron', () => ({
  app: { relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: electron.showOpenDialog },
  nativeImage: { createFromPath: electron.createFromPath },
  nativeTheme: {},
  shell: { openPath: electron.openPath }
}))

import { openFile, readImageFileDataURL, readTextFile, selectTextFileForImport } from './misc'

let outside = ''

beforeEach(() => {
  vi.clearAllMocks()
  root = mkdtempSync(path.join(tmpdir(), 'clash-misc-test-'))
  outside = mkdtempSync(path.join(tmpdir(), 'clash-misc-outside-'))
  electron.openPath.mockResolvedValue('')
  electron.createFromPath.mockReturnValue({ isEmpty: () => true, toDataURL: () => '' })
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

describe('readTextFile', () => {
  it('reads allowed yaml/js files inside dataDir', async () => {
    const file = path.join(root, 'profile.yaml')
    writeFileSync(file, 'proxies: []\n')
    await expect(readTextFile(file)).resolves.toBe('proxies: []\n')
  })

  it('rejects unsupported extensions', async () => {
    const file = path.join(root, 'secret.txt')
    writeFileSync(file, 'secret')
    await expect(readTextFile(file)).rejects.toThrow(/Unsupported file type/)
  })

  it('rejects oversized files', async () => {
    const file = path.join(root, 'huge.yaml')
    writeFileSync(file, '')
    truncateSync(file, 33 * 1024 * 1024)
    await expect(readTextFile(file)).rejects.toThrow(/maximum size/)
  })

  it('rejects files outside dataDir even with an allowed extension', async () => {
    const file = path.join(outside, 'secret.yaml')
    writeFileSync(file, 'secret')
    await expect(readTextFile(file)).rejects.toThrow(/outside the allowed directory/)
  })

  it('rejects symlinks escaping dataDir', async () => {
    const target = path.join(outside, 'external.yaml')
    writeFileSync(target, 'secret')
    const link = path.join(root, 'link.yaml')
    try {
      symlinkSync(target, link, 'file')
    } catch {
      return
    }
    await expect(readTextFile(link)).rejects.toThrow(/outside the allowed directory/)
  })
})

describe('selectTextFileForImport', () => {
  it('reads the file chosen in the main-process dialog', async () => {
    const file = path.join(outside, 'imported.yaml')
    writeFileSync(file, 'proxies: []\n')
    electron.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [file] })

    await expect(selectTextFileForImport(['yml', 'yaml'])).resolves.toEqual({
      name: 'imported.yaml',
      content: 'proxies: []\n'
    })
    expect(electron.showOpenDialog).toHaveBeenCalledWith(
      expect.objectContaining({ properties: ['openFile'] })
    )
  })

  it('returns null when the dialog is canceled', async () => {
    electron.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })
    await expect(selectTextFileForImport(['yaml'])).resolves.toBeNull()
  })

  it('rejects unsupported extension requests and dialog results', async () => {
    await expect(selectTextFileForImport(['exe'])).rejects.toThrow(/Unsupported file type/)
    await expect(selectTextFileForImport([])).rejects.toThrow(/Unsupported file type/)

    const file = path.join(outside, 'plain.txt')
    writeFileSync(file, 'text')
    electron.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [file] })
    await expect(selectTextFileForImport(['yaml'])).rejects.toThrow(/Unsupported file type/)
  })
})

describe('readImageFileDataURL', () => {
  it('reads image files inside dataDir as data URLs', async () => {
    const file = path.join(root, 'avatar.png')
    writeFileSync(file, Buffer.from([1, 2, 3]))
    await expect(readImageFileDataURL(file)).resolves.toBe('data:image/png;base64,AQID')
  })

  it('rejects non-image extensions', async () => {
    const file = path.join(root, 'secret.txt')
    writeFileSync(file, 'secret')
    await expect(readImageFileDataURL(file)).rejects.toThrow(/Unsupported image type/)
  })

  it('rejects image files outside dataDir', async () => {
    const file = path.join(outside, 'secret.png')
    writeFileSync(file, 'secret')
    await expect(readImageFileDataURL(file)).rejects.toThrow(/outside the allowed directory/)
  })

  it('rejects oversized image files', async () => {
    const file = path.join(root, 'huge.png')
    writeFileSync(file, '')
    truncateSync(file, 10 * 1024 * 1024 + 1)
    await expect(readImageFileDataURL(file)).rejects.toThrow(/maximum size/)
  })
})

describe('openFile', () => {
  it('opens valid profile and override files', () => {
    openFile('profile', 'default')
    openFile('override', 'abc', 'yaml')
    expect(electron.openPath).toHaveBeenNthCalledWith(
      1,
      path.join(root, 'profiles', 'default.yaml')
    )
    expect(electron.openPath).toHaveBeenNthCalledWith(2, path.join(root, 'override', 'abc.yaml'))
  })

  it('rejects invalid identifiers, extensions and types', () => {
    expect(() => openFile('profile', '../config')).toThrow(/Invalid profile ID/)
    expect(() => openFile('override', '../config', 'yaml')).toThrow(/Invalid override ID/)
    expect(() => openFile('override', 'abc', '../yaml' as 'yaml')).toThrow(
      /Invalid override extension/
    )
    expect(() => openFile('unknown' as 'profile', 'abc')).toThrow(/Invalid file type/)
    expect(electron.openPath).not.toHaveBeenCalled()
  })
})
