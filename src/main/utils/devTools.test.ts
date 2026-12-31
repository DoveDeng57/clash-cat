import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ isPackaged: false }))

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return mocks.isPackaged
    }
  }
}))

import { assertDevToolsAllowed, isDevToolsPermitted } from './devTools'

const originalAllow = process.env['CLASH_ALLOW_DEVTOOLS']

afterEach(() => {
  mocks.isPackaged = false
  if (originalAllow === undefined) delete process.env['CLASH_ALLOW_DEVTOOLS']
  else process.env['CLASH_ALLOW_DEVTOOLS'] = originalAllow
})

describe('devTools guard', () => {
  it('permits in dev and rejects in packaged builds by default', () => {
    expect(isDevToolsPermitted(false, undefined)).toBe(true)
    expect(isDevToolsPermitted(true, undefined)).toBe(false)
    expect(isDevToolsPermitted(true, '1')).toBe(true)
  })

  it('throws in packaged builds unless explicitly enabled', () => {
    mocks.isPackaged = true
    delete process.env['CLASH_ALLOW_DEVTOOLS']
    expect(() => assertDevToolsAllowed('DevTools')).toThrow(/disabled in production/)
    process.env['CLASH_ALLOW_DEVTOOLS'] = '1'
    expect(() => assertDevToolsAllowed('DevTools')).not.toThrow()
  })
})
