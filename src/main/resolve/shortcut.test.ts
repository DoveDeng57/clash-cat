import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const handlers = new Map<string, () => void>()
  return {
    handlers,
    register: vi.fn((shortcut: string, handler: () => void) => {
      handlers.set(shortcut, handler)
      return true
    }),
    unregister: vi.fn(),
    isRegistered: vi.fn(() => true),
    relaunch: vi.fn(),
    quit: vi.fn(),
    notificationShow: vi.fn(),
    ipcEmit: vi.fn(),
    mainSend: vi.fn(),
    floatingSend: vi.fn(),
    triggerMainWindow: vi.fn(),
    triggerFloatingWindow: vi.fn(),
    getAppConfig: vi.fn(),
    getControledMihomoConfig: vi.fn(),
    patchAppConfig: vi.fn(),
    patchControledMihomoConfig: vi.fn(),
    triggerSysProxy: vi.fn(),
    checkMihomoCorePermissions: vi.fn(),
    quitWithoutCore: vi.fn(),
    requestTunPermissions: vi.fn(),
    restartAsAdmin: vi.fn(),
    showErrorDialog: vi.fn(),
    showTunPermissionDialog: vi.fn(),
    copyEnv: vi.fn(),
    updateTrayIcon: vi.fn(),
    loggerError: vi.fn(),
    loggerWarn: vi.fn()
  }
})

vi.mock('electron', () => ({
  app: { relaunch: mocks.relaunch, quit: mocks.quit },
  globalShortcut: {
    register: mocks.register,
    unregister: mocks.unregister,
    isRegistered: mocks.isRegistered
  },
  ipcMain: { emit: mocks.ipcEmit },
  Notification: class {
    constructor(public options: { title: string }) {}
    show(): void {
      mocks.notificationShow(this.options)
    }
  }
}))
vi.mock('../window', () => ({
  mainWindow: { webContents: { send: mocks.mainSend } },
  triggerMainWindow: mocks.triggerMainWindow
}))
vi.mock('../config', () => ({
  getAppConfig: mocks.getAppConfig,
  getControledMihomoConfig: mocks.getControledMihomoConfig,
  patchAppConfig: mocks.patchAppConfig,
  patchControledMihomoConfig: mocks.patchControledMihomoConfig
}))
vi.mock('../sys/sysproxy', () => ({ triggerSysProxy: mocks.triggerSysProxy }))
vi.mock('../core/manager', () => ({
  checkMihomoCorePermissions: mocks.checkMihomoCorePermissions,
  isElevationCancelledError: () => false,
  quitWithoutCore: mocks.quitWithoutCore,
  requestTunPermissions: mocks.requestTunPermissions,
  restartAsAdmin: mocks.restartAsAdmin,
  showErrorDialog: mocks.showErrorDialog,
  showTunPermissionDialog: mocks.showTunPermissionDialog
}))
vi.mock('../../shared/i18n', () => ({
  default: {
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${JSON.stringify(options)}` : key
  }
}))
vi.mock('./floatingWindow', () => ({
  floatingWindow: { webContents: { send: mocks.floatingSend } },
  triggerFloatingWindow: mocks.triggerFloatingWindow
}))
vi.mock('./tray', () => ({ copyEnv: mocks.copyEnv, updateTrayIcon: mocks.updateTrayIcon }))
vi.mock('../utils/logger', () => ({
  logger: { error: mocks.loggerError, warn: mocks.loggerWarn, info: vi.fn(), debug: vi.fn() }
}))

import { initShortcut, registerShortcut } from './shortcut'

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.handlers.clear()
  mocks.register.mockImplementation((shortcut: string, handler: () => void) => {
    mocks.handlers.set(shortcut, handler)
    return true
  })
  mocks.getControledMihomoConfig.mockResolvedValue({ tun: { enable: false } })
  mocks.patchControledMihomoConfig.mockResolvedValue(undefined)
  mocks.patchAppConfig.mockResolvedValue(undefined)
  mocks.getAppConfig.mockResolvedValue({
    sysProxy: { enable: false },
    showWindowShortcut: '',
    showFloatingWindowShortcut: '',
    triggerSysProxyShortcut: '',
    triggerTunShortcut: '',
    ruleModeShortcut: '',
    globalModeShortcut: '',
    directModeShortcut: '',
    quitWithoutCoreShortcut: '',
    restartAppShortcut: '',
    copyEnvShortcut: ''
  })
})

describe('registerShortcut', () => {
  it('registers the new shortcut before unregistering the old one', async () => {
    mocks.register.mockImplementation((shortcut: string, handler: () => void) => {
      mocks.handlers.set(shortcut, handler)
      // old shortcut must still be registered when the new one is registered
      expect(mocks.unregister).not.toHaveBeenCalled()
      return true
    })
    await expect(registerShortcut('Ctrl+1', 'Ctrl+2', 'ruleModeShortcut')).resolves.toBe(true)
    expect(mocks.unregister).toHaveBeenCalledWith('Ctrl+1')
  })

  it('restores the old shortcut when the new one fails to register', async () => {
    mocks.register.mockImplementation((shortcut: string) => shortcut !== 'Ctrl+2')
    await expect(registerShortcut('Ctrl+1', 'Ctrl+2', 'ruleModeShortcut')).resolves.toBe(false)
    expect(mocks.register).toHaveBeenNthCalledWith(1, 'Ctrl+2', expect.any(Function))
    expect(mocks.register).toHaveBeenNthCalledWith(2, 'Ctrl+1', expect.any(Function))
    expect(mocks.unregister).not.toHaveBeenCalled()
  })

  it('does not re-register when old and new shortcuts are identical', async () => {
    await expect(registerShortcut('Ctrl+1', 'Ctrl+1', 'ruleModeShortcut')).resolves.toBe(true)
    expect(mocks.register).not.toHaveBeenCalled()
    expect(mocks.unregister).not.toHaveBeenCalled()
  })

  it('unregisters the old shortcut when the new value is cleared', async () => {
    await expect(registerShortcut('Ctrl+1', '', 'ruleModeShortcut')).resolves.toBe(true)
    expect(mocks.unregister).toHaveBeenCalledWith('Ctrl+1')
    expect(mocks.register).not.toHaveBeenCalled()
  })

  it('throws before touching existing shortcuts for unknown actions', async () => {
    await expect(registerShortcut('Ctrl+1', 'Ctrl+2', 'unknownAction')).rejects.toThrow(
      /Unknown action/
    )
    expect(mocks.register).not.toHaveBeenCalled()
    expect(mocks.unregister).not.toHaveBeenCalled()
  })

  it('catches callback errors and notifies the user', async () => {
    mocks.patchControledMihomoConfig.mockRejectedValueOnce(new Error('boom'))
    await registerShortcut('', 'Ctrl+3', 'ruleModeShortcut')
    const handler = mocks.handlers.get('Ctrl+3')
    expect(handler).toBeDefined()
    expect(() => handler?.()).not.toThrow()
    await flush()
    expect(mocks.loggerError).toHaveBeenCalledWith(
      expect.stringContaining('ruleModeShortcut'),
      expect.any(Error)
    )
    expect(mocks.notificationShow).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('boom') })
    )
  })

  it('keeps config errors inside the try/catch for the system proxy action', async () => {
    mocks.getAppConfig.mockRejectedValueOnce(new Error('config broken'))
    await registerShortcut('', 'Ctrl+4', 'triggerSysProxyShortcut')
    mocks.handlers.get('Ctrl+4')?.()
    await flush()
    expect(mocks.loggerError).toHaveBeenCalled()
  })

  it('notifies both main and floating windows after state changes', async () => {
    await registerShortcut('', 'Ctrl+5', 'ruleModeShortcut')
    mocks.handlers.get('Ctrl+5')?.()
    await flush()
    expect(mocks.mainSend).toHaveBeenCalledWith('controledMihomoConfigUpdated')
    expect(mocks.floatingSend).toHaveBeenCalledWith('controledMihomoConfigUpdated')
  })
})

describe('initShortcut', () => {
  it('summarizes failed registrations without blocking startup', async () => {
    mocks.getAppConfig.mockResolvedValue({
      showWindowShortcut: 'Ctrl+1',
      showFloatingWindowShortcut: '',
      triggerSysProxyShortcut: '',
      triggerTunShortcut: '',
      ruleModeShortcut: 'Ctrl+2',
      globalModeShortcut: '',
      directModeShortcut: '',
      quitWithoutCoreShortcut: '',
      restartAppShortcut: '',
      copyEnvShortcut: ''
    })
    mocks.register.mockImplementation((shortcut: string) => shortcut !== 'Ctrl+2')
    await expect(initShortcut()).resolves.toBeUndefined()
    expect(mocks.loggerWarn).toHaveBeenCalledWith(
      expect.stringContaining('ruleModeShortcut=Ctrl+2')
    )
    expect(mocks.notificationShow).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('ruleModeShortcut=Ctrl+2') })
    )
  })
})
