import { EventEmitter } from 'events'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { pathToFileURL } from 'url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type MockBounds = { x: number; y: number; width: number; height: number }

class MockWebContents extends EventEmitter {
  crashed = false
  reload = vi.fn()
  invalidate = vi.fn()
  openDevTools = vi.fn()
  setWindowOpenHandler = vi.fn()
  isCrashed = vi.fn(() => this.crashed)
}

class MockBrowserWindow extends EventEmitter {
  webContents = new MockWebContents()
  visible = false
  minimized = false
  maximized = false
  fullScreen = false
  destroyed = false
  bounds: MockBounds
  messageHooks = new Map<number, () => void>()

  constructor(options: Partial<MockBounds> & { show?: boolean } = {}) {
    super()
    this.bounds = {
      x: options.x ?? 100,
      y: options.y ?? 100,
      width: options.width ?? 800,
      height: options.height ?? 600
    }
    this.visible = options.show === true
    h.windows.push(this)
  }

  isDestroyed = vi.fn(() => this.destroyed)
  isVisible = vi.fn(() => !this.destroyed && this.visible)
  isMinimized = vi.fn(() => this.minimized)
  isMaximized = vi.fn(() => this.maximized)
  isFullScreen = vi.fn(() => this.fullScreen)
  getBounds = vi.fn(() => ({ ...this.bounds }))
  getContentBounds = vi.fn(() => ({ ...this.bounds }))
  loadFile = vi.fn(() => Promise.resolve())
  loadURL = vi.fn(() => Promise.resolve())

  hookWindowMessage = vi.fn((message: number, callback: () => void) => {
    this.messageHooks.set(message, callback)
  })

  emitWindowMessage(message: number): void {
    this.messageHooks.get(message)?.()
  }

  show = vi.fn(() => {
    if (this.destroyed) return
    this.visible = true
    this.emit('show')
  })

  hide = vi.fn(() => {
    this.visible = false
  })

  restore = vi.fn(() => {
    if (this.destroyed) return
    this.minimized = false
    this.emit('restore')
  })

  maximize = vi.fn(() => {
    this.maximized = true
    this.emit('maximize')
  })

  center = vi.fn(() => {
    this.bounds.x = 200
    this.bounds.y = 150
  })

  focusOnWebView = vi.fn()

  close = vi.fn(() => {
    let prevented = false
    this.emit('close', {
      preventDefault: () => {
        prevented = true
      }
    })
    if (!prevented) {
      this.destroy()
    }
  })

  destroy = vi.fn(() => {
    if (this.destroyed) return
    this.destroyed = true
    this.visible = false
    this.emit('closed')
  })
}

const h = vi.hoisted(() => ({
  app: null as unknown as EventEmitter,
  shell: null as unknown as { openExternal: ReturnType<typeof vi.fn> },
  screen: null as unknown as EventEmitter & { getAllDisplays: ReturnType<typeof vi.fn> },
  powerMonitor: null as unknown as EventEmitter,
  windows: [] as MockBrowserWindow[],
  displays: [
    {
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 }
    }
  ],
  appConfig: {
    silentStart: false,
    useWindowFrame: false,
    autoQuitWithoutCore: false,
    triggerMainWindowBehavior: 'toggle'
  } as Record<string, unknown>,
  getAppConfigImpl: null as null | (() => Promise<Record<string, unknown>>),
  quitWithoutCore: vi.fn(async () => {}),
  dataDir: '',
  autoReady: true,
  showMessageBox: vi.fn(async () => ({ response: 0 }))
}))

vi.mock('electron', async () => {
  const { EventEmitter } = await import('events')
  h.app = new EventEmitter()
  h.powerMonitor = new EventEmitter()
  h.shell = { openExternal: vi.fn() }
  h.screen = Object.assign(new EventEmitter(), {
    getAllDisplays: vi.fn(() => h.displays)
  })
  return {
    app: h.app,
    screen: h.screen,
    powerMonitor: h.powerMonitor,
    dialog: { showMessageBox: h.showMessageBox },
    Menu: { setApplicationMenu: vi.fn() },
    shell: h.shell,
    BrowserWindow: class extends MockBrowserWindow {
      constructor(options?: Partial<MockBounds> & { show?: boolean }) {
        super(options)
        if (h.autoReady) {
          queueMicrotask(() => {
            if (!this.destroyed) {
              this.webContents.emit('ipc-message', {}, 'rendererFirstContentReady')
            }
          })
        }
      }
    }
  }
})

vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../../resources/icon.png?asset', () => ({ default: 'icon.png' }))
vi.mock('./config', () => ({
  getAppConfig: vi.fn(() =>
    h.getAppConfigImpl ? h.getAppConfigImpl() : Promise.resolve({ ...h.appConfig })
  )
}))
vi.mock('./core/manager', () => ({ quitWithoutCore: h.quitWithoutCore }))
vi.mock('./resolve/tray', () => ({
  hideDockIcon: vi.fn(),
  showDockIcon: vi.fn()
}))
vi.mock('./utils/dirs', () => ({ dataDir: () => h.dataDir }))
vi.mock('./utils/logger', () => ({
  mainWindowLogger: {
    info: vi.fn(async () => {}),
    warn: vi.fn(async () => {}),
    error: vi.fn(async () => {})
  }
}))

const originalPlatform = process.platform

async function loadWindowModule(platform: NodeJS.Platform = 'win32') {
  Object.defineProperty(process, 'platform', { value: platform })
  return await import('./window')
}

beforeEach(() => {
  vi.resetModules()
  h.windows.length = 0
  h.shell?.openExternal.mockClear()
  h.autoReady = true
  h.getAppConfigImpl = null
  h.quitWithoutCore.mockReset().mockResolvedValue(undefined)
  h.showMessageBox.mockReset().mockResolvedValue({ response: 0 })
  h.displays = [
    {
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 }
    }
  ]
  h.appConfig = {
    silentStart: false,
    useWindowFrame: false,
    autoQuitWithoutCore: false,
    triggerMainWindowBehavior: 'toggle'
  }
  h.dataDir = mkdtempSync(path.join(tmpdir(), 'clash-party-window-test-'))
})

afterEach(() => {
  h.app?.removeAllListeners()
  h.screen?.removeAllListeners()
  h.powerMonitor?.removeAllListeners()
  Object.defineProperty(process, 'platform', { value: originalPlatform })
  if (h.dataDir) {
    rmSync(h.dataDir, { recursive: true, force: true })
  }
})

describe('main window remote desktop & GPU surface recovery', () => {
  it('recreates a hidden window on show after GPU process exit instead of showing a stale surface', async () => {
    const winMod = await loadWindowModule('win32')
    await winMod.createWindow()
    const first = h.windows[0]
    expect(first.visible).toBe(true)

    first.close()
    expect(first.visible).toBe(false)

    h.app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed' })
    expect(h.windows).toHaveLength(1)
    expect(first.destroyed).toBe(false)

    winMod.showMainWindow()
    await vi.waitFor(() => expect(h.windows[1]?.visible).toBe(true))
    expect(first.destroyed).toBe(true)
    expect(h.windows[1].focusOnWebView).toHaveBeenCalled()
  })

  it('recreates a hidden window on Windows display topology change or WM_DISPLAYCHANGE and preserves maximized state', async () => {
    h.appConfig.silentStart = true
    const winMod = await loadWindowModule('win32')
    await winMod.createWindow()
    const first = h.windows[0]
    first.show()
    first.maximize()
    first.close()

    // Same-resolution RDP may only deliver WM_DISPLAYCHANGE without changing screen bounds
    first.emitWindowMessage(0x007e)
    expect(h.windows).toHaveLength(1)

    winMod.showMainWindow()
    await vi.waitFor(() => expect(h.windows[1]?.visible).toBe(true))
    expect(first.destroyed).toBe(true)
    expect(h.windows[1].maximize).toHaveBeenCalled()
  })

  it('recreates a stale minimized window on native taskbar restore without leaving a blank surface', async () => {
    const winMod = await loadWindowModule('win32')
    await winMod.createWindow()
    const first = h.windows[0]
    first.maximize()
    first.minimized = true
    first.maximized = false
    // Simulate Windows emitting resize while minimized (must not clear saved maximized state)
    first.emit('resize')

    h.screen.emit('display-removed')
    first.restore()

    await vi.waitFor(() => expect(h.windows[1]?.visible).toBe(true))
    expect(first.destroyed).toBe(true)
    expect(h.windows[1].maximize).toHaveBeenCalled()
  })

  it('does not recreate hidden windows on macOS or Linux for routine display changes', async () => {
    const winMod = await loadWindowModule('darwin')
    await winMod.createWindow()
    const first = h.windows[0]
    first.close()

    h.screen.emit('display-added')
    h.screen.emit('display-metrics-changed', {}, {}, ['scaleFactor'])
    winMod.showMainWindow()

    expect(h.windows).toHaveLength(1)
    expect(first.destroyed).toBe(false)
    expect(first.visible).toBe(true)
    expect(first.webContents.invalidate).toHaveBeenCalledTimes(1)
  })

  it('invalidates and centers an off-screen visible window, while preserving left-snapped (-7px) and empty-display windows', async () => {
    const winMod = await loadWindowModule('win32')
    await winMod.createWindow()
    const first = h.windows[0]

    // Left-snapped window with Windows DWM invisible border must NOT be recentered
    first.bounds = { x: -7, y: 0, width: 960, height: 1040 }
    h.screen.emit('display-metrics-changed', {}, {}, ['workArea'])
    expect(first.center).not.toHaveBeenCalled()
    expect(first.webContents.invalidate).toHaveBeenCalledTimes(1)

    // Transient empty display list during RDP/KVM switch must NOT recenter
    h.displays = []
    first.bounds = { x: 2400, y: 120, width: 800, height: 600 }
    h.screen.emit('display-removed')
    expect(first.center).not.toHaveBeenCalled()

    // Truly off-screen window on restored physical display gets centered
    h.displays = [
      {
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 }
      }
    ]
    h.screen.emit('display-removed')
    expect(first.destroyed).toBe(false)
    expect(first.center).toHaveBeenCalledTimes(1)
  })

  it('only invalidates (does not recreate) a hidden window after routine screen unlock', async () => {
    const winMod = await loadWindowModule('win32')
    await winMod.createWindow()
    const first = h.windows[0]
    first.close()

    h.powerMonitor.emit('unlock-screen')
    winMod.showMainWindow()

    expect(h.windows).toHaveLength(1)
    expect(first.destroyed).toBe(false)
    expect(first.visible).toBe(true)
    expect(first.webContents.invalidate).toHaveBeenCalledTimes(1)
  })

  it('restores a minimized window on triggerMainWindow instead of closing it', async () => {
    const winMod = await loadWindowModule('win32')
    await winMod.createWindow()
    const first = h.windows[0]
    first.minimized = true

    winMod.triggerMainWindow()
    await vi.waitFor(() => expect(first.restore).toHaveBeenCalledTimes(1))
    expect(first.visible).toBe(true)
    expect(first.hide).not.toHaveBeenCalled()
  })

  it('waits for in-flight silentStart createWindow before revealing or returning from createWindow()', async () => {
    h.autoReady = false
    h.appConfig.silentStart = true
    const winMod = await loadWindowModule('win32')

    const creating = winMod.createWindow()
    await vi.waitFor(() => expect(h.windows).toHaveLength(1))
    const first = h.windows[0]

    // Second caller awaiting createWindow() while mainWindow is already constructed must still wait
    let joinedResolved = false
    const joined = winMod.createWindow().then(() => {
      joinedResolved = true
    })
    await Promise.resolve()
    expect(joinedResolved).toBe(false)

    winMod.showMainWindow()
    expect(first.show).not.toHaveBeenCalled()

    first.webContents.emit('ipc-message', {}, 'rendererFirstContentReady')
    await Promise.all([creating, joined])
    expect(joinedResolved).toBe(true)
    await vi.waitFor(() => expect(first.visible).toBe(true))
  })

  it('only invalidates (does not recreate) a hidden window on workArea-only taskbar metric change', async () => {
    const winMod = await loadWindowModule('win32')
    await winMod.createWindow()
    const first = h.windows[0]
    first.close()

    h.screen.emit('display-metrics-changed', {}, {}, ['workArea'])
    winMod.showMainWindow()

    expect(h.windows).toHaveLength(1)
    expect(first.destroyed).toBe(false)
    expect(first.visible).toBe(true)
    expect(first.webContents.invalidate).toHaveBeenCalledTimes(1)
  })

  it('ignores stale close async completion after window was destroyed and recreated', async () => {
    let resolveCloseConfig!: (cfg: Record<string, unknown>) => void
    const winMod = await loadWindowModule('win32')
    await winMod.createWindow()
    const first = h.windows[0]

    h.getAppConfigImpl = () =>
      new Promise((resolve) => {
        resolveCloseConfig = resolve
      })
    first.close()

    // Restore normal config for recreation, trigger stale recreate before old close config resolves
    h.getAppConfigImpl = null
    h.app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed' })
    winMod.showMainWindow()
    await vi.waitFor(() => expect(h.windows[1]?.visible).toBe(true))

    resolveCloseConfig({
      autoQuitWithoutCore: true,
      autoQuitWithoutCoreDelay: 0,
      autoQuitWithoutCoreMode: 'core',
      useDockIcon: false
    })
    await new Promise((resolve) => setTimeout(resolve, 30))

    expect(h.quitWithoutCore).not.toHaveBeenCalled()
    expect(h.windows[1].destroyed).toBe(false)
  })

  it('caps repeated stale-surface recreations within 60s and falls back to invalidate', async () => {
    const winMod = await loadWindowModule('win32')
    await winMod.createWindow()

    for (let i = 0; i < 3; i++) {
      const current = h.windows[h.windows.length - 1]
      current.close()
      h.app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed' })
      winMod.showMainWindow()
      await vi.waitFor(() => expect(h.windows[i + 1]?.visible).toBe(true))
    }

    const fourth = h.windows[h.windows.length - 1]
    fourth.close()
    h.app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed' })
    winMod.showMainWindow()

    expect(h.windows).toHaveLength(4)
    expect(fourth.destroyed).toBe(false)
    expect(fourth.visible).toBe(true)
    expect(fourth.webContents.invalidate).toHaveBeenCalled()
  })

  it('retries main-frame load failures with exponential backoff and stops after five failures', async () => {
    vi.useFakeTimers()
    try {
      const winMod = await loadWindowModule('win32')
      await winMod.createWindow()
      const webContents = h.windows[0].webContents

      webContents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'http://localhost', true)
      webContents.emit(
        'did-fail-load',
        {},
        -105,
        'ERR_NAME_NOT_RESOLVED',
        'http://localhost',
        false
      )
      await vi.advanceTimersByTimeAsync(35000)
      expect(webContents.reload).not.toHaveBeenCalled()

      webContents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'http://localhost', true)
      await vi.advanceTimersByTimeAsync(999)
      expect(webContents.reload).toHaveBeenCalledTimes(0)
      await vi.advanceTimersByTimeAsync(1)
      expect(webContents.reload).toHaveBeenCalledTimes(1)

      webContents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'http://localhost', true)
      await vi.advanceTimersByTimeAsync(1999)
      expect(webContents.reload).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(webContents.reload).toHaveBeenCalledTimes(2)

      webContents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'http://localhost', true)
      await vi.advanceTimersByTimeAsync(4000)
      expect(webContents.reload).toHaveBeenCalledTimes(3)

      webContents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'http://localhost', true)
      await vi.advanceTimersByTimeAsync(8000)
      expect(webContents.reload).toHaveBeenCalledTimes(4)

      webContents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'http://localhost', true)
      await vi.advanceTimersByTimeAsync(60000)
      expect(webContents.reload).toHaveBeenCalledTimes(4)
      expect(h.showMessageBox).toHaveBeenCalledTimes(1)
      expect(winMod.calculateLoadRetryDelay(1)).toBe(1000)
      expect(winMod.calculateLoadRetryDelay(2)).toBe(2000)
      expect(winMod.calculateLoadRetryDelay(3)).toBe(4000)
      expect(winMod.calculateLoadRetryDelay(6)).toBe(30000)
    } finally {
      vi.useRealTimers()
    }
  })

  it('resets load failure backoff after did-finish-load', async () => {
    vi.useFakeTimers()
    try {
      const winMod = await loadWindowModule('win32')
      await winMod.createWindow()
      const webContents = h.windows[0].webContents

      webContents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'http://localhost', true)
      await vi.advanceTimersByTimeAsync(1000)
      expect(webContents.reload).toHaveBeenCalledTimes(1)

      webContents.emit('did-finish-load')
      webContents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'http://localhost', true)
      await vi.advanceTimersByTimeAsync(999)
      expect(webContents.reload).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(webContents.reload).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('main window navigation hardening', () => {
  it('allows the app entry and blocks untrusted navigations while opening external http links', async () => {
    const winMod = await loadWindowModule('win32')
    await winMod.createWindow()
    const webContents = h.windows[0].webContents
    const allowed = pathToFileURL(path.resolve('src/renderer/index.html')).toString()

    const allowedEvent = { preventDefault: vi.fn(), url: `${allowed}#/proxies` }
    webContents.emit('will-navigate', allowedEvent, allowedEvent.url)
    expect(allowedEvent.preventDefault).not.toHaveBeenCalled()

    const externalEvent = { preventDefault: vi.fn(), url: 'https://example.com/docs' }
    webContents.emit('will-navigate', externalEvent, externalEvent.url)
    expect(externalEvent.preventDefault).toHaveBeenCalledTimes(1)
    expect(h.shell.openExternal).toHaveBeenCalledWith('https://example.com/docs')

    const untrustedFileEvent = { preventDefault: vi.fn(), url: 'file:///C:/evil.html' }
    webContents.emit('will-navigate', untrustedFileEvent, untrustedFileEvent.url)
    expect(untrustedFileEvent.preventDefault).toHaveBeenCalledTimes(1)

    const dataEvent = { preventDefault: vi.fn(), url: 'data:text/html,<script>1</script>' }
    webContents.emit('will-navigate', dataEvent, dataEvent.url)
    expect(dataEvent.preventDefault).toHaveBeenCalledTimes(1)
    expect(h.shell.openExternal).toHaveBeenCalledTimes(1)
  })

  it('blocks untrusted subframe navigation', async () => {
    const winMod = await loadWindowModule('win32')
    await winMod.createWindow()
    const webContents = h.windows[0].webContents

    const subframeEvent = {
      preventDefault: vi.fn(),
      url: 'https://evil.example/frame',
      isMainFrame: false
    }
    webContents.emit('will-frame-navigate', subframeEvent)
    expect(subframeEvent.preventDefault).toHaveBeenCalledTimes(1)
  })
})
