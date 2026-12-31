import path from 'path'
import v8 from 'v8'
import { createWriteStream } from 'fs'
import { mkdir, readFile } from 'fs/promises'
import { pipeline } from 'stream/promises'
import { app, ipcMain } from 'electron'
import i18next from 'i18next'
import type { McpAgent } from '../../shared/mcp-agents'
import {
  mihomoChangeProxy,
  mihomoCloseAllConnections,
  mihomoCloseConnection,
  mihomoGroupDelay,
  mihomoGroups,
  mihomoProxies,
  mihomoProxyDelay,
  mihomoProxyProviders,
  mihomoRuleProviders,
  mihomoRules,
  mihomoUnfixedProxy,
  mihomoUpdateProxyProviders,
  mihomoUpdateRuleProviders,
  mihomoUpgrade,
  mihomoUpgradeGeo,
  mihomoUpgradeUI,
  mihomoHotReloadConfig,
  mihomoVersion,
  patchMihomoConfig,
  mihomoSmartGroupWeights,
  mihomoSmartFlushCache,
  mihomoRulesDisable
} from '../core/mihomoApi'
import { checkAutoRun, disableAutoRun, enableAutoRun } from '../sys/autoRun'
import {
  getAppConfig,
  patchAppConfig,
  getControledMihomoConfig,
  patchControledMihomoConfig,
  getProfileConfig,
  getCurrentProfileItem,
  getProfileItem,
  addProfileItem,
  removeProfileItem,
  changeCurrentProfile,
  getProfileStr,
  getProfileImportInfo,
  getFileStr,
  setFileStr,
  saveProfileStr,
  updateProfileItem,
  setProfileConfig,
  getOverrideConfig,
  setOverrideConfig,
  getOverrideItem,
  addOverrideItem,
  removeOverrideItem,
  getOverride,
  setOverride,
  updateOverrideItem,
  convertMrsRuleset
} from '../config'
import {
  quitWithoutCore,
  restartCore,
  grantTunPermissions,
  checkAdminPrivileges,
  restartAsAdmin,
  checkMihomoCorePermissions,
  requestTunPermissions,
  checkHighPrivilegeCore,
  showTunPermissionDialog,
  showErrorDialog,
  getTunElevationStatus,
  uninstallTunService
} from '../core/manager'
import { triggerSysProxy } from '../sys/sysproxy'
import { checkUpdate, downloadAndInstallUpdate } from '../resolve/autoUpdater'
import {
  getFilePath,
  openFile,
  openUWPTool,
  readImageFileDataURL,
  readTextFile,
  selectTextFileForImport,
  resetAppConfig,
  setNativeTheme,
  setupFirewall
} from '../sys/misc'
import { getRuntimeConfig, getRuntimeConfigStr } from '../core/factory'
import { setControlDns, takeDnsOverrideAutoDisabledNotice } from '../core/dnsOverrideGuard'
import { getSmartModelStatus, downloadSmartModel } from '../core/smartModel'
import { exportLocalBackup, importLocalBackup } from '../resolve/backup'
import { getInterfaces } from '../sys/interface'
import {
  closeTrayIcon,
  copyEnv,
  getTrayTrafficStyle,
  showTrayIcon,
  updateTrayIcon,
  updateTrayIconImmediate
} from '../resolve/tray'
import { registerShortcut } from '../resolve/shortcut'
import { closeMainWindow, mainWindow, showMainWindow, triggerMainWindow } from '../window'
import {
  applyTheme,
  fetchThemes,
  importThemes,
  readTheme,
  resolveThemes,
  writeTheme
} from '../resolve/theme'
import { exportGistAgeSecretKey, generateGistAgeKeyPair, getGistUrl } from '../resolve/gistApi'
import { startMonitor } from '../resolve/trafficMonitor'
import {
  closeFloatingWindow,
  recreateFloatingWindow,
  showContextMenu,
  showFloatingWindow
} from '../resolve/floatingWindow'
import { addProfileUpdater, removeProfileUpdater } from '../core/profileUpdater'
import {
  previewPlugin,
  installPlugin,
  loginPlugin,
  removePlugin,
  updatePluginProfile,
  patchPluginItem
} from '../resolve/plugin'
import { getPluginConfig } from '../config/plugin'
import {
  clearTrafficUsage,
  importTrafficUsage,
  queryTrafficUsageBreakdown,
  queryTrafficUsageOverview
} from '../traffic/database'
import {
  getLocalConfig,
  getLocalNode,
  createLocalNodes,
  saveLocalNode,
  removeLocalNode,
  getLocalProxyGroup,
  getLocalRulesEditor,
  saveLocalRules,
  saveLocalRuleProvider,
  createLocalProxyGroup,
  saveLocalProxyGroup,
  removeLocalProxyGroup,
  reorderLocalProxyGroups,
  saveLocalProvider,
  previewLocalConfig,
  exportLocalConfig
} from '../local/service'
import { submitUiPrompt } from './uiPrompt'
import { getImageDataURL } from './image'
import { getPublicUrl } from './publicHttp'
import { codeOf, CPX_GUARD_REFUSED } from '../resolve/plugin/errors'
import { getAppInfo } from './app-info'
import { dataDir, logDir, rulePath } from './dirs'
import { installMihomoCore, getGitHubTags, clearVersionCache } from './github'
import { atomicWriteFile } from './safeFile'
import { type AsyncFn, type IpcHandlerOptions, type SyncFn, registerHandlers } from './ipcCore'
import {
  assertImportTextPath,
  assertFileSize,
  assertPathInside,
  assertStringContent,
  assertThemeImportFiles,
  MAX_READ_BYTES,
  MAX_WRITE_BYTES
} from './pathGuard'
import { isAllowedLatencyUrl, parsePublicHttpUrl } from './url'
import { assertDevToolsAllowed } from './devTools'

async function fetchMihomoTags(
  forceRefresh = false
): Promise<{ name: string; zipball_url: string; tarball_url: string }[]> {
  return await getGitHubTags('MetaCubeX', 'mihomo', forceRefresh)
}

async function installSpecificMihomoCore(version: string): Promise<void> {
  clearVersionCache('MetaCubeX', 'mihomo')
  return await installMihomoCore(version)
}

async function clearMihomoVersionCache(): Promise<void> {
  clearVersionCache('MetaCubeX', 'mihomo')
}

async function getRuleStr(id: string): Promise<string> {
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id)) throw new Error('Invalid profile ID')
  const filePath = await assertPathInside(dataDir(), rulePath(id), 'Rules path')
  await assertFileSize(filePath, MAX_READ_BYTES, { allowMissing: true, label: 'Rules file' })
  try {
    return await readFile(filePath, 'utf-8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  }
}

async function setRuleStr(id: string, str: string): Promise<void> {
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id)) throw new Error('Invalid profile ID')
  assertStringContent(str, MAX_WRITE_BYTES, 'Rules content')
  const filePath = await assertPathInside(dataDir(), rulePath(id), 'Rules path')
  await atomicWriteFile(filePath, str, { encoding: 'utf8' })
}

async function readTextFileGuarded(filePath: string): Promise<string> {
  const content = await readTextFile(filePath)
  assertStringContent(content, MAX_READ_BYTES, 'Import file')
  return content
}

async function getSmartOverrideContent(): Promise<string | null> {
  try {
    const override = await getOverrideItem('smart-core-override')
    return override?.file || null
  } catch {
    return null
  }
}

async function fetchIPInfo(url: string): Promise<unknown> {
  const parsed = parsePublicHttpUrl(url)
  const res = await getPublicUrl<unknown>(parsed.toString(), {
    timeout: 10000,
    responseType: 'json'
  })
  return res.data
}

async function measureLatency(url: string): Promise<number | null> {
  const parsed = parsePublicHttpUrl(url)
  const { networkLatencyTargets = [] } = await getAppConfig()
  if (!isAllowedLatencyUrl(parsed.toString(), networkLatencyTargets)) {
    throw new Error('Latency test URL is not configured')
  }
  try {
    const t0 = Date.now()
    await getPublicUrl<unknown>(parsed.toString(), { timeout: 5000, responseType: 'text' })
    return Date.now() - t0
  } catch (error: unknown) {
    if (codeOf(error) === CPX_GUARD_REFUSED) throw error
    return null
  }
}

async function openDevTools(): Promise<void> {
  assertDevToolsAllowed('DevTools')
  mainWindow?.webContents.openDevTools()
}

async function createHeapSnapshot(): Promise<void> {
  assertDevToolsAllowed('Heap snapshot')
  const dir = logDir()
  await mkdir(dir, { recursive: true })
  const filePath = path.join(dir, `${Date.now()}.heapsnapshot`)
  await pipeline(v8.getHeapSnapshot(), createWriteStream(filePath))
}

async function changeLanguage(lng: string): Promise<void> {
  await i18next.changeLanguage(lng)
  ipcMain.emit('updateTrayMenu')
}

async function setTitleBarOverlay(overlay: Electron.TitleBarOverlayOptions): Promise<void> {
  if (mainWindow && typeof mainWindow.setTitleBarOverlay === 'function') {
    mainWindow.setTitleBarOverlay(overlay)
  }
}

const asyncHandlers: Record<string, AsyncFn> = {
  // Mihomo API
  mihomoVersion,
  mihomoCloseConnection,
  mihomoCloseAllConnections,
  mihomoRules,
  mihomoRulesDisable,
  queryTrafficUsageOverview,
  queryTrafficUsageBreakdown,
  importTrafficUsage,
  clearTrafficUsage,
  mihomoProxies,
  mihomoGroups,
  mihomoProxyProviders,
  mihomoUpdateProxyProviders,
  mihomoRuleProviders,
  mihomoUpdateRuleProviders,
  mihomoChangeProxy,
  mihomoUnfixedProxy,
  mihomoUpgradeGeo,
  mihomoUpgrade,
  mihomoUpgradeUI,
  mihomoProxyDelay,
  mihomoGroupDelay,
  patchMihomoConfig,
  mihomoSmartGroupWeights,
  mihomoSmartFlushCache,
  // AutoRun
  checkAutoRun,
  enableAutoRun,
  disableAutoRun,
  // Config
  getAppConfig,
  patchAppConfig,
  importMcpAgent: async (agent: McpAgent) => (await import('../mcp/agents')).importMcpAgent(agent),
  getControledMihomoConfig,
  patchControledMihomoConfig,
  setControlDns,
  takeDnsOverrideAutoDisabledNotice,
  // Profile
  getProfileConfig,
  setProfileConfig,
  getCurrentProfileItem,
  getProfileItem,
  getProfileStr,
  getProfileImportInfo,
  // 渲染进程的写入都是用户手动改的内容，写入前先校验
  setProfileStr: saveProfileStr,
  addProfileItem,
  removeProfileItem,
  updateProfileItem,
  changeCurrentProfile,
  addProfileUpdater,
  removeProfileUpdater,
  // Override
  getOverrideConfig,
  setOverrideConfig,
  getOverrideItem,
  addOverrideItem,
  removeOverrideItem,
  updateOverrideItem,
  getOverride,
  setOverride,
  // File
  getFileStr,
  setFileStr,
  convertMrsRuleset,
  getRuntimeConfig,
  getRuntimeConfigStr,
  getSmartOverrideContent,
  getRuleStr,
  setRuleStr,
  getLocalConfig,
  getLocalNode,
  createLocalNodes,
  saveLocalNode,
  removeLocalNode,
  getLocalProxyGroup,
  getLocalRulesEditor,
  saveLocalRules,
  saveLocalRuleProvider,
  createLocalProxyGroup,
  saveLocalProxyGroup,
  removeLocalProxyGroup,
  reorderLocalProxyGroups,
  saveLocalProvider,
  previewLocalConfig,
  exportLocalConfig,
  readTextFile: readTextFileGuarded,
  selectTextFileForImport,
  // Core
  restartCore,
  getSmartModelStatus,
  downloadSmartModel,
  mihomoHotReloadConfig,
  startMonitor,
  quitWithoutCore,
  // System
  triggerSysProxy,
  grantTunPermissions,
  checkAdminPrivileges,
  restartAsAdmin,
  checkMihomoCorePermissions,
  requestTunPermissions,
  checkHighPrivilegeCore,
  showTunPermissionDialog,
  showErrorDialog,
  getTunElevationStatus,
  uninstallTunService,
  openUWPTool,
  setupFirewall,
  copyEnv,
  // Update
  checkUpdate,
  downloadAndInstallUpdate,
  fetchMihomoTags,
  installSpecificMihomoCore,
  clearMihomoVersionCache,
  // Backup
  exportLocalBackup,
  importLocalBackup,
  // Theme
  resolveThemes,
  fetchThemes,
  importThemes,
  readTheme,
  writeTheme,
  applyTheme,
  // Tray
  showTrayIcon,
  closeTrayIcon,
  updateTrayIcon,
  getTrayTrafficStyle,
  // Floating Window
  showFloatingWindow,
  closeFloatingWindow,
  recreateFloatingWindow,
  showContextMenu,
  // Plugin
  getPluginConfig,
  previewPlugin,
  installPlugin,
  loginPlugin,
  removePlugin,
  updatePluginProfile,
  patchPluginItem,
  // Misc
  getGistUrl,
  generateGistAgeKeyPair,
  exportGistAgeSecretKey,
  fetchIPInfo,
  measureLatency,
  getImageDataURL,
  readImageFileDataURL,
  getAppInfo,
  changeLanguage,
  setTitleBarOverlay,
  registerShortcut,
  openDevTools,
  createHeapSnapshot
}

const asyncHandlerOptions: Record<string, IpcHandlerOptions> = {
  fetchIPInfo: {
    validate: ([url]) => {
      parsePublicHttpUrl(url)
    }
  },
  measureLatency: {
    validate: ([url]) => {
      parsePublicHttpUrl(url)
    }
  },
  readTextFile: {
    validate: ([filePath]) => {
      assertImportTextPath(filePath)
    }
  },
  selectTextFileForImport: {
    validate: ([extensions]) => {
      if (
        !Array.isArray(extensions) ||
        extensions.length === 0 ||
        extensions.some((ext) => typeof ext !== 'string' || !['js', 'yaml', 'yml'].includes(ext))
      ) {
        throw new Error('Unsupported file type')
      }
    }
  },
  importThemes: {
    validate: ([files]) => {
      assertThemeImportFiles(files)
    }
  }
}

const syncHandlers: Record<string, SyncFn> = {
  resetAppConfig,
  submitUiPrompt,
  getFilePath,
  openFile,
  getInterfaces,
  setNativeTheme,
  getVersion: () => app.getVersion(),
  platform: () => process.platform,
  updateTrayIconImmediate,
  showMainWindow,
  closeMainWindow,
  triggerMainWindow,
  setAlwaysOnTop: (alwaysOnTop: boolean) => mainWindow?.setAlwaysOnTop(alwaysOnTop),
  isAlwaysOnTop: () => mainWindow?.isAlwaysOnTop(),
  relaunchApp: () => {
    app.relaunch()
    app.quit()
  },
  quitApp: () => app.quit()
}

export function registerIpcMainHandlers(): void {
  registerHandlers(ipcMain, asyncHandlers, true, asyncHandlerOptions)
  registerHandlers(ipcMain, syncHandlers, false)
}
