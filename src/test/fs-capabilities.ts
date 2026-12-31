import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let cached: boolean | undefined

// Windows without Developer Mode (or non-admin) cannot create symlinks.
export function supportsSymlinks(): boolean {
  if (cached !== undefined) return cached
  let dir: string | undefined
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clash-party-symlink-probe-'))
    const target = path.join(dir, 'target')
    const link = path.join(dir, 'link')
    fs.writeFileSync(target, '')
    fs.symlinkSync(target, link)
    cached = true
  } catch {
    cached = false
  } finally {
    if (dir) {
      try {
        fs.rmSync(dir, { recursive: true, force: true })
      } catch {
        // best effort cleanup
      }
    }
  }
  return cached
}
