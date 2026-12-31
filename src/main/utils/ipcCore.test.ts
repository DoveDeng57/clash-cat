import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import {
  clearTrustedWebContents,
  registerTrustedWebContents,
  unregisterTrustedWebContents
} from './trustedContents'
import { registerHandlers, serializeInvokeError } from './ipcCore'

type InvokeListener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

function makeEvent(id: number | undefined, options: { parent?: unknown; url?: string } = {}) {
  const sender = { id: id as number }
  const senderFrame = {
    parent: options.parent ?? null,
    url: options.url ?? 'file:///app/index.html'
  }
  return { sender, senderFrame } as unknown as IpcMainInvokeEvent
}

function getHandler(ipc: ReturnType<typeof makeIpcMain>, channel: string): InvokeListener {
  const handler = ipc.handlers.get(channel)
  if (!handler) throw new Error('Missing handler: ' + channel)
  return handler
}

function makeIpcMain() {
  const handlers = new Map<string, InvokeListener>()
  return {
    handlers,
    handle: (channel: string, listener: InvokeListener) => {
      handlers.set(channel, listener)
    }
  }
}

beforeEach(() => {
  clearTrustedWebContents()
  vi.unstubAllEnvs()
})

describe('trusted sender validation', () => {
  it('rejects untrusted webContents', async () => {
    const ipc = makeIpcMain()
    registerHandlers(ipc, { ping: async () => 'pong' }, true)
    const listener = getHandler(ipc, 'ping')
    const result = await listener(makeEvent(99))
    expect(result).toEqual({ invokeError: 'Untrusted IPC sender', invokeErrorName: 'Error' })
  })

  it('rejects subframes even when the window is trusted', async () => {
    const ipc = makeIpcMain()
    registerTrustedWebContents({ id: 1 })
    registerHandlers(ipc, { ping: async () => 'pong' }, true)
    const result = await getHandler(
      ipc,
      'ping'
    )(makeEvent(1, { parent: { url: 'https://iframe.example' } }))
    expect(result).toEqual({ invokeError: 'Untrusted IPC sender', invokeErrorName: 'Error' })
  })

  it('accepts registered windows and allows dev renderer origin', async () => {
    const ipc = makeIpcMain()
    registerTrustedWebContents({ id: 7 })
    registerHandlers(ipc, { ping: async () => 'pong' }, true)
    await expect(getHandler(ipc, 'ping')(makeEvent(7))).resolves.toBe('pong')

    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
    await expect(
      getHandler(ipc, 'ping')(makeEvent(8, { url: 'http://localhost:5173/#/proxies' }))
    ).resolves.toBe('pong')
    await expect(
      getHandler(ipc, 'ping')(makeEvent(8, { url: 'http://localhost:9999/' }))
    ).resolves.toEqual({ invokeError: 'Untrusted IPC sender', invokeErrorName: 'Error' })

    unregisterTrustedWebContents({ id: 7 })
    await expect(getHandler(ipc, 'ping')(makeEvent(7))).resolves.toEqual({
      invokeError: 'Untrusted IPC sender',
      invokeErrorName: 'Error'
    })
  })

  it('rejects sync handlers from untrusted senders', () => {
    const ipc = makeIpcMain()
    registerHandlers(ipc, { version: () => '1.0.0' }, false)
    expect(() => getHandler(ipc, 'version')(makeEvent(42))).toThrow('Untrusted IPC sender')
  })
})

describe('wrap behavior', () => {
  it('keeps invokeError string and adds code/name', async () => {
    const error = Object.assign(new TypeError('nope'), { code: 'EACCES' })
    expect(serializeInvokeError(error)).toEqual({
      invokeError: 'nope',
      invokeErrorCode: 'EACCES',
      invokeErrorName: 'TypeError'
    })
    expect(serializeInvokeError('oops')).toEqual({ invokeError: 'oops' })
    expect(serializeInvokeError(123)).toEqual({ invokeError: 'Unknown Error' })
  })

  it('runs async validation before the handler and returns serialized errors', async () => {
    const ipc = makeIpcMain()
    registerTrustedWebContents({ id: 1 })
    const handler = vi.fn(async (value: string) => value.toUpperCase())
    registerHandlers(ipc, { echo: handler }, true, {
      echo: {
        validate: ([value]) => {
          if (typeof value !== 'string') throw new Error('value must be string')
        }
      }
    })
    const listener = getHandler(ipc, 'echo')
    await expect(listener(makeEvent(1), 'ok')).resolves.toBe('OK')
    await expect(listener(makeEvent(1), 5)).resolves.toEqual({
      invokeError: 'value must be string',
      invokeErrorName: 'Error'
    })
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('serializes thrown handler errors', async () => {
    const ipc = makeIpcMain()
    registerTrustedWebContents({ id: 1 })
    registerHandlers(
      ipc,
      {
        fail: async () => {
          throw Object.assign(new Error('failed'), { code: 42 })
        }
      },
      true
    )
    await expect(getHandler(ipc, 'fail')(makeEvent(1))).resolves.toEqual({
      invokeError: 'failed',
      invokeErrorCode: '42',
      invokeErrorName: 'Error'
    })
  })
})
