import { realpathSync } from 'fs'
import { stat } from 'fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'path'

export const MAX_READ_BYTES = 32 * 1024 * 1024
export const MAX_WRITE_BYTES = 16 * 1024 * 1024
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
export const MAX_THEME_FILE_BYTES = 1024 * 1024
export const MAX_THEME_FILES = 20

const IMPORTABLE_TEXT_EXTENSIONS = new Set(['.yaml', '.yml', '.js'])
const RESOURCE_ID_PATTERN = /^[A-Za-z0-9_-]+$/
const OVERRIDE_READ_EXTENSIONS = new Set(['js', 'yaml', 'log'])
const OVERRIDE_WRITE_EXTENSIONS = new Set(['js', 'yaml'])

export function assertResourceId(value: unknown, label = 'ID'): asserts value is string {
  if (typeof value !== 'string' || !RESOURCE_ID_PATTERN.test(value)) {
    throw new Error(`Invalid ${label}`)
  }
}

export function assertOverrideExt(
  ext: unknown,
  mode: 'read' | 'write' = 'write'
): asserts ext is 'js' | 'yaml' | 'log' {
  const allowed = mode === 'read' ? OVERRIDE_READ_EXTENSIONS : OVERRIDE_WRITE_EXTENSIONS
  if (typeof ext !== 'string' || !allowed.has(ext)) {
    throw new Error('Invalid override extension')
  }
}

export function assertPathInsideSync(
  parentDir: string,
  candidatePath: string,
  label = 'Path'
): string {
  const resolvedCandidate = resolve(candidatePath)
  const resolvedParent = (() => {
    try {
      return realpathSync(parentDir)
    } catch {
      return resolve(parentDir)
    }
  })()

  let realCandidate: string
  try {
    realCandidate = realpathSync(resolvedCandidate)
  } catch {
    const parent = dirname(resolvedCandidate)
    const realParent = (() => {
      try {
        return realpathSync(parent)
      } catch {
        return parent
      }
    })()
    realCandidate = join(realParent, basename(resolvedCandidate))
  }

  if (!isPathInside(resolvedParent, realCandidate)) {
    throw new Error(`${label} is outside the allowed directory`)
  }
  return resolvedCandidate
}

export function isPathInside(parentDir: string, candidatePath: string): boolean {
  const rel = relative(resolve(parentDir), resolve(candidatePath))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

export async function assertPathInside(
  parentDir: string,
  candidatePath: string,
  label = 'Path'
): Promise<string> {
  const resolvedCandidate = resolve(candidatePath)
  const { realpath } = await import('fs/promises')
  const resolvedParent = await realpath(parentDir).catch(() => resolve(parentDir))

  let realCandidate: string
  try {
    realCandidate = await realpath(resolvedCandidate)
  } catch {
    const parent = dirname(resolvedCandidate)
    const realParent = await realpath(parent).catch(() => parent)
    realCandidate = join(realParent, basename(resolvedCandidate))
  }

  if (!isPathInside(resolvedParent, realCandidate)) {
    throw new Error(`${label} is outside the allowed directory`)
  }
  return resolvedCandidate
}

export async function assertFileSize(
  filePath: string,
  maxBytes: number,
  options: { allowMissing?: boolean; label?: string } = {}
): Promise<void> {
  let info
  try {
    info = await stat(filePath)
  } catch (error) {
    if (options.allowMissing && (error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  if (!info.isFile()) {
    throw new Error(`${options.label ?? 'Path'} is not a regular file`)
  }
  if (info.size > maxBytes) {
    throw new Error(`${options.label ?? 'File'} exceeds maximum size (${maxBytes} bytes)`)
  }
}

export function assertStringContent(
  content: unknown,
  maxBytes: number,
  label = 'Content'
): asserts content is string {
  if (typeof content !== 'string') {
    throw new Error(`${label} must be a string`)
  }
  if (Buffer.byteLength(content, 'utf8') > maxBytes) {
    throw new Error(`${label} exceeds maximum size (${maxBytes} bytes)`)
  }
}

export function assertImportTextPath(filePath: unknown): asserts filePath is string {
  if (typeof filePath !== 'string' || filePath.trim() === '') {
    throw new Error('Invalid file path')
  }
  const ext = extname(filePath).toLowerCase()
  if (!IMPORTABLE_TEXT_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported file type: ${ext || 'unknown'}`)
  }
}

export function assertClassicFileName(name: unknown, extension: string): asserts name is string {
  if (
    typeof name !== 'string' ||
    name === '' ||
    basename(name) !== name ||
    name.includes('..') ||
    extname(name).toLowerCase() !== extension
  ) {
    throw new Error('Invalid file name')
  }
}

export function assertThemeImportFiles(files: unknown): asserts files is string[] {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('No theme files selected')
  }
  if (files.length > MAX_THEME_FILES) {
    throw new Error(`Too many theme files (maximum ${MAX_THEME_FILES})`)
  }
  for (const file of files) {
    if (typeof file !== 'string' || file.trim() === '') {
      throw new Error('Invalid theme file path')
    }
    if (extname(file).toLowerCase() !== '.css') {
      throw new Error('Only .css theme files are allowed')
    }
  }
}
