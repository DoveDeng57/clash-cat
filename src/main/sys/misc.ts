import { exec, execFile } from 'child_process'
import { readFile } from 'fs/promises'
import path, { basename } from 'path'
import { promisify } from 'util'
import { app, dialog, nativeImage, nativeTheme, shell } from 'electron'
import i18next from 'i18next'
import {
  dataDir,
  exePath,
  mihomoCorePath,
  overridePath,
  profilePath,
  resourcesDir
} from '../utils/dirs'
import { requestDataReset } from '../utils/resetData'
import { checkAdminPrivileges } from '../core/admin'
import {
  assertFileSize,
  assertImportTextPath,
  assertOverrideExt,
  assertPathInside,
  assertPathInsideSync,
  assertResourceId,
  assertStringContent,
  MAX_IMAGE_BYTES,
  MAX_READ_BYTES
} from '../utils/pathGuard'

const IMPORTABLE_DIALOG_EXTENSIONS = new Set(['js', 'yaml', 'yml'])
const IMAGE_MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.icns': 'image/icns'
}

export function getFilePath(
  ext: string[],
  title?: string,
  filterName?: string
): string[] | undefined {
  return dialog.showOpenDialogSync({
    title: title || i18next.t('common.dialog.selectSubscriptionFile'),
    filters: [{ name: filterName || `${ext} file`, extensions: ext }],
    properties: ['openFile']
  })
}

export async function readTextFile(filePath: string): Promise<string> {
  assertImportTextPath(filePath)
  const safePath = await assertPathInside(dataDir(), filePath, 'Import file')
  await assertFileSize(safePath, MAX_READ_BYTES, { label: 'Import file' })
  const content = await readFile(safePath, 'utf8')
  assertStringContent(content, MAX_READ_BYTES, 'Import file')
  return content
}

export async function selectTextFileForImport(
  extensions: string[]
): Promise<{ name: string; content: string } | null> {
  if (
    !Array.isArray(extensions) ||
    extensions.length === 0 ||
    extensions.some((ext) => typeof ext !== 'string' || !IMPORTABLE_DIALOG_EXTENSIONS.has(ext))
  ) {
    throw new Error('Unsupported file type')
  }
  const result = await dialog.showOpenDialog({
    title: i18next.t('common.dialog.selectSubscriptionFile'),
    filters: [{ name: `${extensions.join('/')} file`, extensions }],
    properties: ['openFile']
  })
  if (result.canceled || result.filePaths.length === 0) return null
  const filePath = result.filePaths[0]
  assertImportTextPath(filePath)
  await assertFileSize(filePath, MAX_READ_BYTES, { label: 'Import file' })
  const content = await readFile(filePath, 'utf8')
  assertStringContent(content, MAX_READ_BYTES, 'Import file')
  return { name: basename(filePath), content }
}

export async function readImageFileDataURL(filePath: string): Promise<string> {
  if (typeof filePath !== 'string' || filePath.trim() === '') {
    throw new Error('Invalid image path')
  }
  const ext = path.extname(filePath).toLowerCase()
  const mimeType = IMAGE_MIME_TYPES[ext]
  if (!mimeType) {
    throw new Error(`Unsupported image type: ${ext || 'unknown'}`)
  }
  const safePath = await assertPathInside(dataDir(), filePath, 'Image path')
  await assertFileSize(safePath, MAX_IMAGE_BYTES, { label: 'Image file' })
  if (['.ico', '.icns'].includes(ext)) {
    const icon = nativeImage.createFromPath(safePath)
    if (!icon.isEmpty()) return icon.toDataURL()
  }

  const data = await readFile(safePath)
  return `data:${mimeType};base64,${data.toString('base64')}`
}

export function openFile(type: 'profile' | 'override', id: string, ext?: 'yaml' | 'js'): void {
  if (type === 'profile') {
    assertResourceId(id, 'profile ID')
    const filePath = assertPathInsideSync(dataDir(), profilePath(id), 'Profile path')
    void shell.openPath(filePath)
    return
  }
  if (type === 'override') {
    assertResourceId(id, 'override ID')
    const resolvedExt = ext || 'js'
    assertOverrideExt(resolvedExt, 'write')
    const filePath = assertPathInsideSync(dataDir(), overridePath(id, resolvedExt), 'Override path')
    void shell.openPath(filePath)
    return
  }
  throw new Error('Invalid file type')
}

export async function openUWPTool(): Promise<void> {
  const execPromise = promisify(exec)
  const execFilePromise = promisify(execFile)
  const uwpToolPath = path.join(resourcesDir(), 'files', 'enableLoopback.exe')

  const isAdmin = await checkAdminPrivileges()

  if (!isAdmin) {
    const escapedPath = uwpToolPath.replace(/'/g, "''")
    const command = `powershell -NoProfile -Command "Start-Process -FilePath '${escapedPath}' -Verb RunAs -Wait"`

    await execPromise(command, { windowsHide: true })
    return
  }
  await execFilePromise(uwpToolPath)
}

export async function setupFirewall(): Promise<void> {
  const execPromise = promisify(exec)

  if (process.platform === 'win32') {
    const rules = [
      { name: 'mihomo', program: mihomoCorePath('mihomo') },
      { name: 'mihomo-alpha', program: mihomoCorePath('mihomo-alpha') },
      { name: 'Mihomo Party', program: exePath() }
    ]
    for (const rule of rules) {
      await execPromise(`netsh advfirewall firewall delete rule name="${rule.name}"`, {
        shell: 'cmd'
      }).catch(() => {})
      await execPromise(
        `netsh advfirewall firewall add rule name="${rule.name}" dir=in action=allow program="${rule.program}" enable=yes profile=any`,
        { shell: 'cmd' }
      )
    }
  }
}

export function setNativeTheme(theme: 'system' | 'light' | 'dark'): void {
  nativeTheme.themeSource = theme
}

export function resetAppConfig(): void {
  requestDataReset()
  app.relaunch()
  app.quit()
}
