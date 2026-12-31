import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  assertClassicFileName,
  assertFileSize,
  assertImportTextPath,
  assertPathInside,
  assertStringContent,
  assertThemeImportFiles,
  isPathInside,
  MAX_THEME_FILE_BYTES,
  MAX_WRITE_BYTES
} from './pathGuard'

let root = ''

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'clash-path-guard-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('isPathInside / assertPathInside', () => {
  it('accepts files inside the root and rejects traversal/outside paths', async () => {
    expect(isPathInside(root, path.join(root, 'a', 'b.txt'))).toBe(true)
    expect(isPathInside(root, path.join(root, '..', 'escape.txt'))).toBe(false)
    expect(isPathInside(root, `${root}-sibling/x`)).toBe(false)

    const inside = path.join(root, 'work', 'config.yaml')
    mkdirSync(path.dirname(inside), { recursive: true })
    writeFileSync(inside, 'x')
    await expect(assertPathInside(root, inside)).resolves.toBe(inside)
    await expect(assertPathInside(root, path.join(root, '..', 'x.yaml'))).rejects.toThrow(
      /outside the allowed directory/
    )
  })
})

describe('size and content guards', () => {
  it('checks file size and missing files', async () => {
    const file = path.join(root, 'big.bin')
    writeFileSync(file, Buffer.alloc(2048))
    await expect(assertFileSize(file, 1024)).rejects.toThrow(/maximum size/)
    await expect(assertFileSize(file, 4096)).resolves.toBeUndefined()
    await expect(assertFileSize(path.join(root, 'missing'), 1024)).rejects.toThrow()
    await expect(
      assertFileSize(path.join(root, 'missing'), 1024, { allowMissing: true })
    ).resolves.toBeUndefined()
  })

  it('validates string content size', () => {
    expect(() => assertStringContent('abc', 10)).not.toThrow()
    expect(() => assertStringContent('a'.repeat(11), 10)).toThrow(/maximum size/)
    expect(() => assertStringContent(123, 10)).toThrow(/must be a string/)
    expect(() => assertStringContent('a'.repeat(MAX_WRITE_BYTES + 1), MAX_WRITE_BYTES)).toThrow()
  })
})

describe('file name and extension guards', () => {
  it('only accepts importable text extensions', () => {
    expect(() => assertImportTextPath('/tmp/a.yaml')).not.toThrow()
    expect(() => assertImportTextPath('/tmp/a.yml')).not.toThrow()
    expect(() => assertImportTextPath('/tmp/a.js')).not.toThrow()
    expect(() => assertImportTextPath('/tmp/a.txt')).toThrow(/Unsupported file type/)
    expect(() => assertImportTextPath('')).toThrow(/Invalid file path/)
  })

  it('validates classic file names', () => {
    expect(() => assertClassicFileName('dark.css', '.css')).not.toThrow()
    expect(() => assertClassicFileName('../dark.css', '.css')).toThrow()
    expect(() => assertClassicFileName('dir/dark.css', '.css')).toThrow()
    expect(() => assertClassicFileName('dark.js', '.css')).toThrow()
  })

  it('validates theme import list', () => {
    expect(() => assertThemeImportFiles(['/tmp/a.css'])).not.toThrow()
    expect(() => assertThemeImportFiles([])).toThrow()
    expect(() => assertThemeImportFiles(['/tmp/a.js'])).toThrow(/Only .css/)
    expect(() =>
      assertThemeImportFiles(Array.from({ length: 21 }, (_, i) => `/tmp/${i}.css`))
    ).toThrow(/Too many/)
    expect(MAX_THEME_FILE_BYTES).toBe(1024 * 1024)
  })
})
