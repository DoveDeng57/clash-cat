import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { assertTrustedSender } from './trustedContents'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AsyncFn = (...args: any[]) => Promise<any>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SyncFn = (...args: any[]) => any

export interface InvokeErrorEnvelope {
  invokeError: string
  invokeErrorCode?: string
  invokeErrorName?: string
}

export interface IpcHandlerOptions {
  validate?: (args: unknown[]) => void | Promise<void>
}

export function serializeInvokeError(error: unknown): InvokeErrorEnvelope {
  if (error && typeof error === 'object') {
    const record = error as { message?: unknown; code?: unknown; name?: unknown }
    const result: InvokeErrorEnvelope = {
      invokeError:
        typeof record.message === 'string'
          ? record.message
          : record.message !== undefined
            ? String(record.message)
            : 'Unknown Error'
    }
    if (typeof record.code === 'string' || typeof record.code === 'number') {
      result.invokeErrorCode = String(record.code)
    }
    if (typeof record.name === 'string' && record.name !== '') {
      result.invokeErrorName = record.name
    }
    return result
  }
  return { invokeError: typeof error === 'string' ? error : 'Unknown Error' }
}

export function wrapAsync<T extends AsyncFn>(
  fn: T,
  options: IpcHandlerOptions = {}
): (...args: Parameters<T>) => Promise<ReturnType<T> | InvokeErrorEnvelope> {
  return async (...args) => {
    try {
      if (options.validate) await options.validate(args)
      return await fn(...args)
    } catch (e) {
      return serializeInvokeError(e)
    }
  }
}

export function registerHandlers(
  ipcMain: Pick<IpcMain, 'handle'>,
  handlers: Record<string, AsyncFn | SyncFn>,
  async = true,
  options: Record<string, IpcHandlerOptions> = {}
): void {
  for (const [channel, handler] of Object.entries(handlers)) {
    const channelOptions = options[channel] ?? {}
    if (async) {
      ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
        const wrapped = wrapAsync(handler as AsyncFn, channelOptions)
        return (async () => {
          try {
            assertTrustedSender(event)
          } catch (error) {
            return serializeInvokeError(error)
          }
          return await wrapped(...args)
        })()
      })
    } else {
      ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
        assertTrustedSender(event)
        if (channelOptions.validate) {
          const validation = channelOptions.validate(args)
          if (validation && typeof (validation as Promise<void>).then === 'function') {
            throw new Error('Async validation is not supported for sync handlers')
          }
        }
        return (handler as SyncFn)(...args)
      })
    }
  }
}
