import { EventEmitter } from 'events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installNavigationGuard } from './navigationGuard'

const h = vi.hoisted(() => ({
  openExternal: vi.fn()
}))

vi.mock('electron', () => ({
  shell: { openExternal: h.openExternal }
}))

class MockWebContents extends EventEmitter {}

function makeEvent(url: string, isMainFrame = true) {
  return { url, isMainFrame, preventDefault: vi.fn() }
}

beforeEach(() => {
  h.openExternal.mockReset()
})

describe('installNavigationGuard', () => {
  it('allows registered app entry and blocks untrusted file/data urls', () => {
    const contents = new MockWebContents()
    installNavigationGuard(contents, 'file:///C:/app/out/renderer/index.html')

    const allowed = makeEvent('file:///C:/app/out/renderer/index.html#/proxies')
    contents.emit('will-navigate', allowed, allowed.url)
    expect(allowed.preventDefault).not.toHaveBeenCalled()

    const evilFile = makeEvent('file:///C:/app/evil.html')
    contents.emit('will-navigate', evilFile, evilFile.url)
    expect(evilFile.preventDefault).toHaveBeenCalledTimes(1)

    const dataUrl = makeEvent('data:text/html,<script>alert(1)</script>')
    contents.emit('will-navigate', dataUrl, dataUrl.url)
    expect(dataUrl.preventDefault).toHaveBeenCalledTimes(1)
    expect(h.openExternal).not.toHaveBeenCalled()
  })

  it('blocks in-window http(s) navigation and opens system browser', () => {
    const contents = new MockWebContents()
    installNavigationGuard(contents, 'file:///C:/app/out/renderer/index.html')

    const external = makeEvent('https://example.com/docs')
    contents.emit('will-navigate', external, external.url)
    expect(external.preventDefault).toHaveBeenCalledTimes(1)
    expect(h.openExternal).toHaveBeenCalledTimes(1)
    expect(h.openExternal).toHaveBeenCalledWith('https://example.com/docs')
  })

  it('handles legacy navigate events without event.url and rejects unknown targets', () => {
    const contents = new MockWebContents()
    installNavigationGuard(contents, 'http://localhost:5173/')

    const external = { preventDefault: vi.fn() }
    contents.emit('will-navigate', external, 'https://example.com/legacy')
    expect(external.preventDefault).toHaveBeenCalledTimes(1)
    expect(h.openExternal).toHaveBeenCalledWith('https://example.com/legacy')

    const dev = { ...makeEvent('http://localhost:5173/#/x'), url: undefined }
    contents.emit('will-navigate', dev, 'http://localhost:5173/#/x')
    expect(dev.preventDefault).not.toHaveBeenCalled()
  })

  it('blocks untrusted subframe navigation without opening external browser', () => {
    const contents = new MockWebContents()
    installNavigationGuard(contents, 'file:///C:/app/out/renderer/index.html')

    const subframe = makeEvent('https://evil.example/frame', false)
    contents.emit('will-frame-navigate', subframe)
    expect(subframe.preventDefault).toHaveBeenCalledTimes(1)
    expect(h.openExternal).not.toHaveBeenCalled()

    const mainFrame = makeEvent('https://example.com/', true)
    contents.emit('will-frame-navigate', mainFrame)
    expect(mainFrame.preventDefault).not.toHaveBeenCalled()
  })
})
