import type { IpcMainInvokeEvent } from 'electron'

const trustedIds = new Set<number>()
const trustedAllowedUrls = new Map<number, string>()

type WebContentsLike = { id?: unknown } | null | undefined

export interface TrustedWebContentsOptions {
  allowedUrl?: string
}

function extractId(webContents: WebContentsLike): number | undefined {
  const id = webContents?.id
  return typeof id === 'number' ? id : undefined
}

export function registerTrustedWebContents(
  webContents: WebContentsLike,
  options: TrustedWebContentsOptions = {}
): void {
  const id = extractId(webContents)
  if (id === undefined) return
  trustedIds.add(id)
  if (typeof options.allowedUrl === 'string' && options.allowedUrl.length > 0) {
    trustedAllowedUrls.set(id, options.allowedUrl)
  } else {
    trustedAllowedUrls.delete(id)
  }
}

export function unregisterTrustedWebContents(webContents: WebContentsLike): void {
  const id = extractId(webContents)
  if (id === undefined) return
  trustedIds.delete(id)
  trustedAllowedUrls.delete(id)
}

export function clearTrustedWebContents(): void {
  trustedIds.clear()
  trustedAllowedUrls.clear()
}

function normalizeFileUrl(url: URL): { host: string; pathname: string } | null {
  if (url.protocol !== 'file:') return null
  let pathname: string
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    return null
  }
  if (process.platform === 'win32' && /^\/[A-Za-z]:\//.test(pathname)) {
    pathname = pathname.toLowerCase()
  }
  return { host: url.host.toLowerCase(), pathname }
}

export function isUrlAllowedForTrustedEntry(
  candidateUrl: string | undefined,
  allowedUrl: string
): boolean {
  if (!candidateUrl) return false
  try {
    const candidate = new URL(candidateUrl)
    const allowed = new URL(allowedUrl)
    if (allowed.protocol === 'file:') {
      const actualFile = normalizeFileUrl(candidate)
      const allowedFile = normalizeFileUrl(allowed)
      return (
        actualFile !== null &&
        allowedFile !== null &&
        actualFile.host === allowedFile.host &&
        actualFile.pathname === allowedFile.pathname
      )
    }
    if (allowed.protocol === 'http:' || allowed.protocol === 'https:') {
      return candidate.origin === allowed.origin
    }
    return false
  } catch {
    return false
  }
}

function isDevRendererOrigin(url: string | undefined): boolean {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!devUrl || !url) return false
  try {
    return new URL(url).origin === new URL(devUrl).origin
  } catch {
    return false
  }
}

export function assertTrustedSender(
  event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>
): void {
  let frame: Electron.WebFrameMain | null
  try {
    frame = event.senderFrame
  } catch {
    throw new Error('Untrusted IPC sender')
  }
  if (!frame || frame.parent !== null) {
    throw new Error('Untrusted IPC sender')
  }

  const id = extractId(event.sender)
  if (id !== undefined && trustedIds.has(id)) {
    const allowedUrl = trustedAllowedUrls.get(id)
    if (!allowedUrl || isUrlAllowedForTrustedEntry(frame.url, allowedUrl)) return
  }
  if (isDevRendererOrigin(frame.url)) return
  throw new Error('Untrusted IPC sender')
}
