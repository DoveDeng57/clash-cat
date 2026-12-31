// Minimal Electron stub for Vitest (node environment).
// Tests that need Electron behaviour must override it with vi.mock('electron', ...).
// The stub exists so importing modules that depend on `electron` never loads the
// Electron npm package, which may try to download a binary in CI.

type AnyFn = (...args: unknown[]) => unknown

function unsupported(name: string): AnyFn {
  return () => {
    throw new Error(`electron.${name} is not available in the test stub`)
  }
}

function createStubObject(prefix: string): Record<string, unknown> {
  return new Proxy<Record<string, unknown>>(
    {},
    {
      get(target, prop) {
        if (typeof prop === 'symbol') return undefined
        if (prop in target) return target[prop]
        return unsupported(`${prefix}.${String(prop)}`)
      }
    }
  )
}

export const app = {
  getPath: () => '',
  getPathSync: () => '',
  setPath: () => {},
  getVersion: () => '0.0.0-test',
  getName: () => 'clash-party-test',
  setName: () => {},
  isPackaged: false,
  on: () => app,
  once: () => app,
  whenReady: () => Promise.resolve(),
  quit: () => {},
  exit: () => {},
  requestSingleInstanceLock: () => true,
  setAsDefaultProtocolClient: () => true
}

export const dialog = {
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showSaveDialog: async () => ({ canceled: true, filePath: undefined }),
  showMessageBox: async () => ({ response: 0, checkboxChecked: false }),
  showErrorBox: () => {}
}

export class BrowserWindow {
  static getAllWindows: () => BrowserWindow[] = () => []
  static getFocusedWindow: () => BrowserWindow | null = () => null
  static fromWebContents: () => BrowserWindow | null = () => null

  webContents = createStubObject('BrowserWindow.webContents')
  constructor(..._args: unknown[]) {
    void _args
  }
  on(..._args: unknown[]): this {
    return this
  }
  once(..._args: unknown[]): this {
    return this
  }
  loadURL(..._args: unknown[]): Promise<void> {
    return Promise.resolve()
  }
  reload(): void {
    return
  }
  show(): void {
    return
  }
  hide(): void {
    return
  }
  destroy(): void {
    return
  }
  close(): void {
    return
  }
  isDestroyed(): boolean {
    return false
  }
  isMinimized(): boolean {
    return false
  }
  restore(): void {
    return
  }
  focus(): void {
    return
  }
}

export const ipcMain = {
  handle: () => {},
  removeHandler: () => {},
  on: () => {},
  removeAllListeners: () => {}
}

export const ipcRenderer = {
  invoke: async () => undefined,
  send: () => {},
  on: () => {},
  removeListener: () => {},
  removeAllListeners: () => {}
}

export const shell = {
  openExternal: async () => {},
  showItemInFolder: () => {},
  openPath: async () => '',
  trashItem: async () => {}
}

export const net = {
  request: unsupported('net.request'),
  fetch: async () => {
    throw new Error('electron.net.fetch is not available in the test stub')
  }
}

export const session = {
  defaultSession: createStubObject('session.defaultSession'),
  fromPartition: () => createStubObject('session.fromPartition')
}

export const screen = createStubObject('screen')
export const Menu = createStubObject('Menu')
export const Tray = class {}
export const globalShortcut = {
  register: () => true,
  unregister: () => {},
  unregisterAll: () => {},
  isRegistered: () => false
}
export const nativeImage = createStubObject('nativeImage')
export const clipboard = createStubObject('clipboard')
export const Notification = class {}
export const powerMonitor = createStubObject('powerMonitor')
export const protocol = createStubObject('protocol')
export const webContents = createStubObject('webContents')
export const contextBridge = {
  exposeInMainWorld: () => {}
}
export const autoUpdater = createStubObject('autoUpdater')

export default {
  app,
  dialog,
  BrowserWindow,
  ipcMain,
  ipcRenderer,
  shell,
  net,
  session,
  screen,
  Menu,
  Tray,
  globalShortcut,
  nativeImage,
  clipboard,
  Notification,
  powerMonitor,
  protocol,
  webContents,
  contextBridge,
  autoUpdater
}
