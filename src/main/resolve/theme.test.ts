import { mkdtempSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ themesDir: '', applyCss: vi.fn() }))

vi.mock('../utils/dirs', () => ({ themesDir: () => mocks.themesDir }))
vi.mock('../config', () => ({ getControledMihomoConfig: vi.fn(async () => ({})) }))
vi.mock('../utils/chromeRequest', () => ({ get: vi.fn() }))
vi.mock('../window', () => ({
  mainWindow: {
    webContents: {
      removeInsertedCSS: vi.fn(async () => {}),
      insertCSS: vi.fn(async () => 'key')
    }
  }
}))
vi.mock('./floatingWindow', () => ({
  floatingWindow: {
    webContents: {
      removeInsertedCSS: vi.fn(async () => {}),
      insertCSS: vi.fn(async () => 'key')
    }
  }
}))

import { importThemes, readTheme, writeTheme, applyTheme } from './theme'

beforeEach(() => {
  mocks.themesDir = mkdtempSync(path.join(tmpdir(), 'clash-theme-test-'))
})

afterEach(() => {
  rmSync(mocks.themesDir, { recursive: true, force: true })
})

describe('theme import/read/write', () => {
  it('imports only css files with generated unique names', async () => {
    const source = path.join(mocks.themesDir, 'source.css')
    writeFileSync(source, 'body { color: red; }')
    await importThemes([source])
    const imported = readdirSync(mocks.themesDir).filter((name) => name !== 'source.css')
    expect(imported).toHaveLength(1)
    expect(imported[0]).toMatch(/-source\.css$/)
  })

  it('rejects non-css and oversized theme files', async () => {
    const js = path.join(mocks.themesDir, 'theme.js')
    writeFileSync(js, 'alert(1)')
    await expect(importThemes([js])).rejects.toThrow(/\.css/)

    const huge = path.join(mocks.themesDir, 'huge.css')
    writeFileSync(huge, '')
    truncateSync(huge, 2 * 1024 * 1024)
    await expect(importThemes([huge])).rejects.toThrow(/maximum size/)

    await expect(importThemes([])).rejects.toThrow()
  })

  it('rejects path traversal in readTheme/writeTheme', async () => {
    await expect(readTheme('../config.yaml')).rejects.toThrow(/Invalid file name/)
    await expect(writeTheme('../evil.css', 'x')).rejects.toThrow(/Invalid file name/)
    await expect(writeTheme('ok.css', 'body{}')).resolves.toBeUndefined()
    await expect(readTheme('ok.css')).resolves.toBe('body{}')
  })

  it('applies theme css', async () => {
    await writeTheme('custom.css', 'body{}')
    await expect(applyTheme('custom.css')).resolves.toBeUndefined()
  })
})
