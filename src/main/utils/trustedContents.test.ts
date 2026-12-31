import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import {
  assertTrustedSender,
  clearTrustedWebContents,
  isUrlAllowedForTrustedEntry,
  registerTrustedWebContents,
  unregisterTrustedWebContents
} from './trustedContents'

function makeEvent(id: number, url: string, parent: unknown = null): IpcMainInvokeEvent {
  return {
    sender: { id },
    senderFrame: { parent, url }
  } as unknown as IpcMainInvokeEvent
}

beforeEach(() => {
  clearTrustedWebContents()
  vi.unstubAllEnvs()
})

describe('isUrlAllowedForTrustedEntry', () => {
  it('matches production file entries exactly while allowing hash and query', () => {
    const allowed =
      'file:///C:/Program%20Files/Clash%20Party/resources/app.asar/out/renderer/index.html'
    expect(isUrlAllowedForTrustedEntry(allowed, allowed)).toBe(true)
    expect(isUrlAllowedForTrustedEntry(`${allowed}#/proxies`, allowed)).toBe(true)
    expect(isUrlAllowedForTrustedEntry(`${allowed}?tab=1`, allowed)).toBe(true)
    expect(
      isUrlAllowedForTrustedEntry(
        'file:///C:/Program%20Files/Clash%20Party/resources/app.asar/out/renderer/evil.html',
        allowed
      )
    ).toBe(false)
    expect(isUrlAllowedForTrustedEntry('file:///etc/passwd', allowed)).toBe(false)
    expect(isUrlAllowedForTrustedEntry('data:text/html,<script>1</script>', allowed)).toBe(false)
    expect(isUrlAllowedForTrustedEntry(undefined, allowed)).toBe(false)
  })

  it('matches dev entries by origin', () => {
    const allowed = 'http://localhost:5173/'
    expect(isUrlAllowedForTrustedEntry('http://localhost:5173/#/proxies', allowed)).toBe(true)
    expect(isUrlAllowedForTrustedEntry('http://localhost:5173/other.html', allowed)).toBe(true)
    expect(isUrlAllowedForTrustedEntry('http://localhost:9999/', allowed)).toBe(false)
    expect(isUrlAllowedForTrustedEntry('https://localhost:5173/', allowed)).toBe(false)
  })
})

describe('trusted sender URL validation', () => {
  it('accepts registered window only when sender URL matches its entry', () => {
    const allowed = 'file:///C:/app/out/renderer/index.html'
    registerTrustedWebContents({ id: 1 }, { allowedUrl: allowed })

    expect(() => assertTrustedSender(makeEvent(1, allowed))).not.toThrow()
    expect(() => assertTrustedSender(makeEvent(1, `${allowed}#/proxies`))).not.toThrow()
    expect(() => assertTrustedSender(makeEvent(1, 'file:///C:/app/evil.html'))).toThrow(
      'Untrusted IPC sender'
    )
    expect(() =>
      assertTrustedSender(makeEvent(1, 'file:///C:/app/out/renderer/data.html'))
    ).toThrow('Untrusted IPC sender')
    expect(() => assertTrustedSender(makeEvent(1, 'data:text/html,test'))).toThrow(
      'Untrusted IPC sender'
    )
  })

  it('rejects subframes from a trusted window and clears registration state', () => {
    const allowed = 'file:///C:/app/out/renderer/index.html'
    registerTrustedWebContents({ id: 2 }, { allowedUrl: allowed })

    expect(() =>
      assertTrustedSender(makeEvent(2, allowed, { url: 'https://iframe.example' }))
    ).toThrow('Untrusted IPC sender')

    unregisterTrustedWebContents({ id: 2 })
    expect(() => assertTrustedSender(makeEvent(2, allowed))).toThrow('Untrusted IPC sender')

    registerTrustedWebContents({ id: 3 }, { allowedUrl: allowed })
    unregisterTrustedWebContents({ id: 3 })
    registerTrustedWebContents({ id: 3 }, { allowedUrl: 'file:///D:/other/index.html' })
    expect(() => assertTrustedSender(makeEvent(3, allowed))).toThrow('Untrusted IPC sender')
  })

  it('still permits dev renderer origin for dev windows', () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
    expect(() => assertTrustedSender(makeEvent(4, 'http://localhost:5173/#/proxies'))).not.toThrow()
    expect(() => assertTrustedSender(makeEvent(4, 'http://localhost:9999/'))).toThrow(
      'Untrusted IPC sender'
    )
  })
})
