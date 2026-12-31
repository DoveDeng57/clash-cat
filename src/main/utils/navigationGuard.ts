import { shell } from 'electron'
import { isUrlAllowedForTrustedEntry } from './trustedContents'
import { isHttpUrl } from './url'

interface NavigationEvent {
  preventDefault(): void
}

interface NavigateEvent extends NavigationEvent {
  url?: string
}

interface FrameNavigateEvent extends NavigationEvent {
  url?: string
  isMainFrame?: boolean
}

interface NavigationGuardWebContents {
  on(event: 'will-navigate', listener: (event: NavigateEvent, legacyUrl?: string) => void): unknown
  on(event: 'will-frame-navigate', listener: (event: FrameNavigateEvent) => void): unknown
}

function openExternalHttpUrl(url: string): void {
  try {
    void Promise.resolve(shell.openExternal(url)).catch(() => {})
  } catch {
    // Ignore failures to hand off external URLs to the OS browser.
  }
}

export function installNavigationGuard(
  webContents: NavigationGuardWebContents,
  allowedUrl: string
): void {
  webContents.on('will-navigate', (event, legacyUrl) => {
    const targetUrl = typeof event.url === 'string' ? event.url : legacyUrl
    if (targetUrl && isUrlAllowedForTrustedEntry(targetUrl, allowedUrl)) return
    event.preventDefault()
    if (targetUrl && isHttpUrl(targetUrl)) {
      openExternalHttpUrl(targetUrl)
    }
  })

  webContents.on('will-frame-navigate', (event) => {
    // Main-frame navigations are handled by will-navigate; only enforce subframes here.
    if (event.isMainFrame !== false) return
    if (typeof event.url === 'string' && isUrlAllowedForTrustedEntry(event.url, allowedUrl)) return
    event.preventDefault()
  })
}
