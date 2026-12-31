import {
  chmodSync,
  createWriteStream,
  createReadStream,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync
} from 'fs'
import { writeFile } from 'fs/promises'
import { randomBytes } from 'crypto'
import { platform } from 'os'
import { join } from 'path'
import { createGunzip } from 'zlib'
import AdmZip from 'adm-zip'
import { stopCore } from '../core/manager'
import { getAppConfig } from '../config'
import { specificCoreDir } from './dirs'
import * as chromeRequest from './chromeRequest'
import { createLogger } from './logger'
import { KeyedWriteQueue } from './safeFile'
import { buildGitHubDownloadUrls as buildDownloadUrls } from './githubProxy'

const log = createLogger('GitHub')

function cleanupTempFile(path: string): void {
  try {
    if (existsSync(path)) rmSync(path, { recursive: true, force: true })
  } catch (error) {
    log.warn(`Failed to remove temporary file ${path}`, error)
  }
}

export interface GitHubTag {
  name: string
  zipball_url: string
  tarball_url: string
}

interface VersionCache {
  data: GitHubTag[]
  timestamp: number
}

const CACHE_EXPIRY = 5 * 60 * 1000

const GITHUB_API_CONFIG = {
  BASE_URL: 'https://api.github.com',
  API_VERSION: '2022-11-28',
  TAGS_PER_PAGE: 100
}

const CORE_ASSET_MAP: Record<string, string> = {
  'win-386': 'mihomo-windows-386',
  'win-amd64': 'mihomo-windows-amd64-compatible',
  'win-arm64': 'mihomo-windows-arm64',
  'darwin-amd64': 'mihomo-darwin-amd64-compatible',
  'darwin-arm64': 'mihomo-darwin-arm64',
  'linux-386': 'mihomo-linux-386',
  'linux-amd64': 'mihomo-linux-amd64-compatible',
  'linux-armv6': 'mihomo-linux-armv6',
  'linux-armv7': 'mihomo-linux-armv7',
  'linux-arm64': 'mihomo-linux-arm64'
}

function normalizePlatform(plat: string): string {
  if (plat === 'win32' || plat === 'windows') return 'win'
  return plat
}

function getArmVersion(): string {
  const config = process.config as { variables?: { arm_version?: string | number } } | undefined
  return String(config?.variables?.arm_version ?? '') === '6' ? 'armv6' : 'armv7'
}

function normalizeArch(arch: string): string {
  if (arch === 'x64' || arch === 'amd64' || arch === 'x86_64') return 'amd64'
  if (arch === 'ia32' || arch === 'x86' || arch === '386') return '386'
  if (arch === 'aarch64') return 'arm64'
  if (arch === 'arm') return getArmVersion()
  return arch
}

export function getMihomoCoreAssetName(plat: string, arch: string): string {
  const key = `${normalizePlatform(plat)}-${normalizeArch(arch)}`
  const name = CORE_ASSET_MAP[key]
  if (!name) {
    throw new Error(`Unsupported platform "${plat}-${arch}"`)
  }
  return name
}

const installLocks = new KeyedWriteQueue()

const versionCache = new Map<string, VersionCache>()

/**
 * 获取 GitHub 仓库的标签列表（带缓存）
 * @param owner 仓库所有者
 * @param repo 仓库名称
 * @param forceRefresh 是否强制刷新缓存
 * @returns 标签列表
 */
export async function getGitHubTags(
  owner: string,
  repo: string,
  forceRefresh = false
): Promise<GitHubTag[]> {
  const cacheKey = `${owner}/${repo}`

  // 检查缓存
  if (!forceRefresh && versionCache.has(cacheKey)) {
    const cache = versionCache.get(cacheKey)
    if (cache && Date.now() - cache.timestamp < CACHE_EXPIRY) {
      log.debug(`Returning cached tags for ${owner}/${repo}`)
      return cache.data
    }
  }

  try {
    log.debug(`Fetching tags for ${owner}/${repo}`)
    const response = await chromeRequest.get<GitHubTag[]>(
      `${GITHUB_API_CONFIG.BASE_URL}/repos/${owner}/${repo}/tags?per_page=${GITHUB_API_CONFIG.TAGS_PER_PAGE}`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': GITHUB_API_CONFIG.API_VERSION
        },
        responseType: 'json',
        timeout: 10000
      }
    )

    // 更新缓存
    versionCache.set(cacheKey, {
      data: response.data,
      timestamp: Date.now()
    })

    log.debug(`Successfully fetched ${response.data.length} tags for ${owner}/${repo}`)
    return response.data
  } catch (error) {
    log.error(`Failed to fetch tags for ${owner}/${repo}`, error)
    if (error instanceof Error) {
      throw new Error(`GitHub API error: ${error.message}`)
    }
    throw new Error('Failed to fetch version list')
  }
}

/**
 * 清除版本缓存
 * @param owner 仓库所有者
 * @param repo 仓库名称
 */
export function clearVersionCache(owner: string, repo: string): void {
  const cacheKey = `${owner}/${repo}`
  const hasCache = versionCache.has(cacheKey)
  versionCache.delete(cacheKey)
  log.debug(`Cache ${hasCache ? 'cleared' : 'not found'} for ${owner}/${repo}`)
}

/**
 * 下载 GitHub Release 资产
 * @param url 下载 URL
 * @param outputPath 输出路径
 */
export async function downloadGitHubAsset(url: string, outputPath: string): Promise<void> {
  const { githubProxy = '' } = await getAppConfig()
  const urls = buildDownloadUrls(url, githubProxy)
  let lastError: unknown
  for (const candidate of urls) {
    try {
      log.debug(`Downloading asset from ${candidate}`)
      const response = await chromeRequest.get(candidate, {
        responseType: 'arraybuffer',
        timeout: 30000
      })
      // chromeRequest 对任何状态码都 resolve，所以这里必须自己判断。否则镜像返回的
      // 404/502 错误页会被当成下载成功写进内核文件，而且直接 return、不再尝试后续镜像。
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`)
      }
      await writeFile(outputPath, Buffer.from(response.data as Buffer))
      log.debug(`Successfully downloaded asset to ${outputPath}`)
      return
    } catch (error) {
      log.warn(`Download failed from ${candidate}, trying next`, error)
      lastError = error
    }
  }
  log.error(`Failed to download asset from all sources`, lastError)
  throw lastError instanceof Error
    ? new Error(`Download error: ${lastError.message}`)
    : new Error('Failed to download core file')
}

/**
 * 安装特定版本的 mihomo 核心
 * @param version 版本号
 */
export async function installMihomoCore(version: string): Promise<void> {
  return installLocks.run('mihomo-specific', () => installMihomoCoreUnlocked(version))
}

async function installMihomoCoreUnlocked(version: string): Promise<void> {
  const plat = platform()
  const arch = process.arch
  const name = getMihomoCoreAssetName(plat, arch)
  const isWin = plat === 'win32'
  const urlExt = isWin ? 'zip' : 'gz'
  const coreDir = specificCoreDir()
  const targetFile = `mihomo-specific${isWin ? '.exe' : ''}`
  const targetPath = join(coreDir, targetFile)
  const tempDir = join(
    coreDir,
    `.tmp-${targetFile}-${process.pid}-${randomBytes(8).toString('hex')}`
  )

  try {
    log.info(`Installing mihomo core version ${version}`)

    const downloadURL = `https://github.com/MetaCubeX/mihomo/releases/download/${version}/${name}-${version}.${urlExt}`
    mkdirSync(coreDir, { recursive: true })
    mkdirSync(tempDir, { recursive: true })
    const tempZip = join(tempDir, `temp-core.${urlExt}`)
    const exeFile = `${name}${isWin ? '.exe' : ''}`

    // 如果目标文件已存在，先停止核心
    if (existsSync(targetPath)) {
      log.debug('Stopping core before extracting new core file')
      // 先停止核心
      await stopCore(true)
    }

    // 下载文件
    await downloadGitHubAsset(downloadURL, tempZip)

    // 解压文件
    if (urlExt === 'zip') {
      log.debug(`Extracting ZIP file ${tempZip}`)
      const zip = new AdmZip(tempZip)
      const entries = zip.getEntries()
      const entry = entries.find((e) => e.entryName.includes(exeFile))

      if (entry) {
        zip.extractEntryTo(entry, coreDir, false, true, false, targetFile)
        log.debug(`Successfully extracted ${exeFile} to ${targetPath}`)
      } else {
        throw new Error(`Executable file not found in zip: ${exeFile}`)
      }
    } else {
      // 处理.gz 文件
      // 先解压到临时文件再原子替换：直接往 targetPath 写的话，解压中途失败
      // 会把原本可用的内核截断成半个文件，用户连回退都没得回退。
      log.debug(`Extracting GZ file ${tempZip}`)
      const stagingPath = join(tempDir, targetFile)
      const readStream = createReadStream(tempZip)
      const writeStream = createWriteStream(stagingPath)

      try {
        await new Promise<void>((resolve, reject) => {
          const gunzip = createGunzip()
          const onError = (error: Error): void => {
            log.error('Gzip decompression failed', error)
            readStream.destroy()
            gunzip.destroy()
            writeStream.destroy()
            reject(new Error(`Gzip decompression failed: ${error.message}`))
          }

          readStream.on('error', onError)
          gunzip.on('error', onError)
          writeStream.on('error', onError)

          readStream
            .pipe(gunzip)
            .pipe(writeStream)
            .on('finish', () => {
              log.debug('Gunzip finished')
              resolve()
            })
        })

        // 用 chmodSync 而不是拼 shell 命令：macOS 的数据目录是
        // ~/Library/Application Support/... ，路径里带空格，未加引号的
        // `chmod 755 <path>` 必然失败，而失败只被 warn 掉，用户拿到的是
        // 一个没有执行权限的内核，表现为「装好了但起不来」。
        chmodSync(stagingPath, 0o755)
        log.debug('Chmod binary finished')
        renameSync(stagingPath, targetPath)
      } catch (error) {
        try {
          if (existsSync(stagingPath)) rmSync(stagingPath)
        } catch {
          // ignore
        }
        throw error
      }
    }

    log.info(`Successfully installed mihomo core version ${version}`)
  } catch (error) {
    log.error('Failed to install mihomo core', error)
    throw new Error(
      `Failed to install core: ${error instanceof Error ? error.message : String(error)}`
    )
  } finally {
    cleanupTempFile(tempDir)
  }
}
