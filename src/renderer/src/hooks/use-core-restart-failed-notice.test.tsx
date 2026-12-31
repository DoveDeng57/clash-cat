import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  on: vi.fn(),
  warning: vi.fn(),
  t: vi.fn<(key: string, options?: Record<string, unknown>) => string>(),
  cleanup: undefined as undefined | (() => void)
}))

vi.mock('react', () => ({
  useEffect: (effect: () => void | (() => void)): void => {
    h.cleanup = effect() || undefined
  }
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: h.t }) }))
vi.mock('@renderer/components/base/toast', () => ({ toast: { warning: h.warning } }))

import { useCoreRestartFailedNotice } from './use-core-restart-failed-notice'

beforeEach(() => {
  vi.resetAllMocks()
  h.t.mockImplementation((key: string) => key)
  vi.stubGlobal('window', { electron: { ipcRenderer: { on: h.on } } })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useCoreRestartFailedNotice', () => {
  it('subscribes to coreRestartFailed and shows a localized manual restart notice', () => {
    const unsubscribe = vi.fn()
    h.on.mockReturnValue(unsubscribe)

    useCoreRestartFailedNotice()

    expect(h.on).toHaveBeenCalledWith('coreRestartFailed', expect.any(Function))
    const listener = h.on.mock.calls[0][1] as (event: unknown, payload: unknown) => void

    listener({}, { message: 'spawn failed' })

    expect(h.t).toHaveBeenCalledWith('core.restartFailed.notice', { error: 'spawn failed' })
    expect(h.t).toHaveBeenCalledWith('core.restartFailed.title')
    expect(h.warning).toHaveBeenCalledWith(
      'core.restartFailed.notice',
      'core.restartFailed.title',
      10000
    )
    expect(h.cleanup).toBe(unsubscribe)
  })

  it('falls back to a generic error when the payload has no message', () => {
    h.on.mockReturnValue(() => {})
    useCoreRestartFailedNotice()
    const listener = h.on.mock.calls[0][1] as (event: unknown, payload: unknown) => void

    listener({}, { message: '   ' })

    expect(h.t).toHaveBeenCalledWith('core.restartFailed.unknownError')
    expect(h.t).toHaveBeenCalledWith('core.restartFailed.notice', {
      error: 'core.restartFailed.unknownError'
    })
  })
})
