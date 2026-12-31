import { app, globalShortcut, ipcMain, Notification } from 'electron'
import { mainWindow, triggerMainWindow } from '../window'
import {
  getAppConfig,
  getControledMihomoConfig,
  patchAppConfig,
  patchControledMihomoConfig
} from '../config'
import { triggerSysProxy } from '../sys/sysproxy'
import {
  checkMihomoCorePermissions,
  isElevationCancelledError,
  quitWithoutCore,
  requestTunPermissions,
  restartAsAdmin,
  showErrorDialog,
  showTunPermissionDialog
} from '../core/manager'
import i18next from '../../shared/i18n'
import { floatingWindow, triggerFloatingWindow } from './floatingWindow'
import { copyEnv, updateTrayIcon } from './tray'
import { logger } from '../utils/logger'

type ShortcutHandler = () => void | Promise<void>
type ConfigUpdateChannel = 'appConfigUpdated' | 'controledMihomoConfigUpdated'

function notifyConfigUpdated(channel: ConfigUpdateChannel): void {
  for (const win of [mainWindow, floatingWindow]) {
    if (!win) continue
    try {
      win.webContents.send(channel)
    } catch {
      // window may be closing
    }
  }
}

function notify(title: string): void {
  try {
    new Notification({ title }).show()
  } catch {
    // notifications may be unavailable
  }
}

function buildHandler(action: string): ShortcutHandler {
  switch (action) {
    case 'showWindowShortcut':
      return () => {
        triggerMainWindow(true)
      }
    case 'showFloatingWindowShortcut':
      return async () => {
        await triggerFloatingWindow()
      }
    case 'triggerSysProxyShortcut':
      return async () => {
        try {
          const {
            sysProxy: { enable }
          } = await getAppConfig()
          await triggerSysProxy(!enable)
          await patchAppConfig({ sysProxy: { enable: !enable } })
          notify(
            i18next.t(
              !enable
                ? 'common.notification.systemProxyEnabled'
                : 'common.notification.systemProxyDisabled'
            )
          )
          notifyConfigUpdated('appConfigUpdated')
        } finally {
          ipcMain.emit('updateTrayMenu')
          await updateTrayIcon()
        }
      }
    case 'triggerTunShortcut':
      return async () => {
        try {
          const { tun } = await getControledMihomoConfig()
          const enable = tun?.enable ?? false
          if (!enable) {
            const hasPermissions = await checkMihomoCorePermissions()
            if (!hasPermissions) {
              if (process.platform === 'win32') {
                const confirmed = await showTunPermissionDialog()
                if (!confirmed) return
                await restartAsAdmin()
                return
              }
              try {
                await requestTunPermissions()
              } catch (error) {
                if (!isElevationCancelledError(error)) {
                  await showErrorDialog(i18next.t('tun.permissions.failed'), String(error))
                }
                return
              }
            }
            await patchControledMihomoConfig({ tun: { enable: true }, dns: { enable: true } })
          } else {
            await patchControledMihomoConfig({ tun: { enable: false } })
          }
          notify(
            i18next.t(
              !enable ? 'common.notification.tunEnabled' : 'common.notification.tunDisabled'
            )
          )
          notifyConfigUpdated('controledMihomoConfigUpdated')
        } finally {
          ipcMain.emit('updateTrayMenu')
          await updateTrayIcon()
        }
      }
    case 'ruleModeShortcut':
      return async () => {
        try {
          await patchControledMihomoConfig({ mode: 'rule' })
          notify(i18next.t('common.notification.ruleMode'))
          notifyConfigUpdated('controledMihomoConfigUpdated')
        } finally {
          ipcMain.emit('updateTrayMenu')
          await updateTrayIcon()
        }
      }
    case 'globalModeShortcut':
      return async () => {
        try {
          await patchControledMihomoConfig({ mode: 'global' })
          notify(i18next.t('common.notification.globalMode'))
          notifyConfigUpdated('controledMihomoConfigUpdated')
        } finally {
          ipcMain.emit('updateTrayMenu')
          await updateTrayIcon()
        }
      }
    case 'directModeShortcut':
      return async () => {
        try {
          await patchControledMihomoConfig({ mode: 'direct' })
          notify(i18next.t('common.notification.directMode'))
          notifyConfigUpdated('controledMihomoConfigUpdated')
        } finally {
          ipcMain.emit('updateTrayMenu')
          await updateTrayIcon()
        }
      }
    case 'quitWithoutCoreShortcut':
      return async () => {
        await quitWithoutCore()
      }
    case 'restartAppShortcut':
      return () => {
        app.relaunch()
        app.quit()
      }
    case 'copyEnvShortcut':
      return async () => {
        const shellType = process.platform === 'win32' ? 'powershell' : 'bash'
        try {
          await copyEnv(shellType)
          notify(i18next.t('common.notification.copyEnvSuccess'))
        } catch (error) {
          notify(error instanceof Error ? error.message : String(error))
        }
      }
    default:
      throw new Error(`Unknown action: ${action}`)
  }
}

function wrapHandler(action: string, handler: ShortcutHandler): () => void {
  return (): void => {
    void Promise.resolve()
      .then(handler)
      .catch((error: unknown) => {
        logger.error(`Shortcut action ${action} failed`, error)
        notify(
          i18next.t('common.error.shortcutRegistrationFailedWithError', {
            error: error instanceof Error ? error.message : String(error)
          })
        )
      })
  }
}

export async function registerShortcut(
  oldShortcut: string,
  newShortcut: string,
  action: string
): Promise<boolean> {
  const handler = buildHandler(action)

  if (oldShortcut === newShortcut) {
    return true
  }

  if (newShortcut === '') {
    if (oldShortcut !== '') globalShortcut.unregister(oldShortcut)
    return true
  }

  let registered = false
  try {
    registered = globalShortcut.register(newShortcut, wrapHandler(action, handler))
  } catch (error: unknown) {
    logger.error(`Failed to register shortcut ${newShortcut} for ${action}`, error)
  }

  if (!registered) {
    if (oldShortcut !== '') {
      try {
        if (!globalShortcut.register(oldShortcut, wrapHandler(action, handler))) {
          logger.warn(`Failed to restore shortcut ${oldShortcut} for ${action}`)
        }
      } catch (error: unknown) {
        logger.warn(`Failed to restore shortcut ${oldShortcut} for ${action}`, error)
      }
    }
    return false
  }

  if (oldShortcut !== '') {
    globalShortcut.unregister(oldShortcut)
  }
  return true
}

export async function initShortcut(): Promise<void> {
  const config = await getAppConfig()
  const actions = [
    'showWindowShortcut',
    'showFloatingWindowShortcut',
    'triggerSysProxyShortcut',
    'triggerTunShortcut',
    'ruleModeShortcut',
    'globalModeShortcut',
    'directModeShortcut',
    'quitWithoutCoreShortcut',
    'restartAppShortcut',
    'copyEnvShortcut'
  ] as const

  const failed: string[] = []
  for (const action of actions) {
    const shortcut = config[action]
    if (!shortcut) continue
    try {
      const ok = await registerShortcut('', shortcut, action)
      if (!ok) failed.push(`${action}=${shortcut}`)
    } catch (error: unknown) {
      logger.warn(`Failed to register shortcut for ${action}`, error)
      failed.push(`${action}=${shortcut}`)
    }
  }

  if (failed.length > 0) {
    logger.warn(`Failed to register ${failed.length} shortcut(s): ${failed.join(', ')}`)
    notify(
      i18next.t('common.error.shortcutRegistrationFailedWithError', {
        error: failed.join(', ')
      })
    )
  }
}
