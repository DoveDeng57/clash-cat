import { readFile, rm } from 'fs/promises'
import { existsSync } from 'fs'
import { dataDir, overrideConfigPath, overridePath } from '../utils/dirs'
import * as chromeRequest from '../utils/chromeRequest'
import { parse, stringify } from '../utils/yaml'
import { atomicWriteFile } from '../utils/safeFile'
import { DEFAULT_MIHOMO_PORTS } from '../../shared/appConfig'
import { getControledMihomoConfig } from './controledMihomo'
import { runtimeConfigWriteQueue } from './runtimeConfigQueue'
import { parseRemoteUrl } from '../utils/url'
import {
  assertOverrideExt,
  assertPathInside,
  assertResourceId,
  assertStringContent
} from '../utils/pathGuard'

const MAX_OVERRIDE_BYTES = 5 * 1024 * 1024

let overrideConfig: IOverrideConfig // override.yaml
// 每次经写队列提交的写入 +1：一次迟到的冷加载 / 强制读取不得用旧内容覆盖比它新的缓存（与 profile.ts 同型）
let overrideConfigVersion = 0
// 与 profile.yaml 共用（见 runtimeConfigQueue.ts）
const overrideConfigWriteQueue = runtimeConfigWriteQueue

// Legacy YAML can contain numeric IDs (including .inf). Convert them before
// JSON cloning turns non-finite numbers into null, breaking the sortable UI.
function normalizeOverrideIds(config: IOverrideConfig): IOverrideConfig {
  if (Array.isArray(config.items)) {
    config.items = config.items.map((item) =>
      item && typeof item.id === 'number' ? { ...item, id: String(item.id) } : item
    )
  }
  return config
}

export async function getOverrideConfig(force = false): Promise<IOverrideConfig> {
  if (force || !overrideConfig) {
    const seen = overrideConfigVersion
    const data = await readFile(overrideConfigPath(), 'utf-8')
    const loaded = (parse(data) || { items: [] }) as IOverrideConfig
    // 读取期间有写入提交：磁盘与缓存都已比这次读取新，保留缓存
    if (overrideConfigVersion === seen || !overrideConfig) overrideConfig = loaded
  }
  if (typeof overrideConfig !== 'object') overrideConfig = { items: [] }
  if (!Array.isArray(overrideConfig.items)) overrideConfig.items = []
  return JSON.parse(JSON.stringify(normalizeOverrideIds(overrideConfig))) as IOverrideConfig
}

export async function setOverrideConfig(config: IOverrideConfig): Promise<void> {
  await overrideConfigWriteQueue.run(async () => {
    const nextConfig = JSON.parse(JSON.stringify(normalizeOverrideIds(config))) as IOverrideConfig
    await atomicWriteFile(overrideConfigPath(), stringify(nextConfig), { encoding: 'utf8' })
    overrideConfig = nextConfig
    overrideConfigVersion++
  })
}

// 在写队列内部重新读取后再修改，避免「队列外读快照 → 长时间 await → 整体写回」吞掉并发修改
export async function updateOverrideConfig(
  updater: (config: IOverrideConfig) => IOverrideConfig
): Promise<void> {
  await overrideConfigWriteQueue.run(async () => {
    const data = await readFile(overrideConfigPath(), 'utf-8')
    const currentConfig = (parse(data) || { items: [] }) as IOverrideConfig
    if (typeof currentConfig !== 'object') {
      throw new Error('Override config is invalid')
    }
    if (!Array.isArray(currentConfig.items)) currentConfig.items = []
    const nextConfig = updater(
      JSON.parse(JSON.stringify(normalizeOverrideIds(currentConfig))) as IOverrideConfig
    )
    await atomicWriteFile(overrideConfigPath(), stringify(nextConfig), { encoding: 'utf8' })
    overrideConfig = nextConfig
    overrideConfigVersion++
  })
}

export async function getOverrideItem(id: string | undefined): Promise<IOverrideItem | undefined> {
  const { items } = await getOverrideConfig()
  return items.find((item) => item.id === id)
}

async function resolveOverrideFilePath(
  id: string,
  ext: 'js' | 'yaml' | 'log',
  mode: 'read' | 'write'
): Promise<string> {
  assertResourceId(id, 'override ID')
  assertOverrideExt(ext, mode)
  return await assertPathInside(dataDir(), overridePath(id, ext), 'Override path')
}

export async function updateOverrideItem(item: IOverrideItem): Promise<void> {
  if (!item || typeof item !== 'object') {
    throw new Error('Invalid override item')
  }
  assertResourceId(item.id, 'override ID')
  await updateOverrideConfig((config) => {
    const index = config.items.findIndex((i) => i.id === item.id)
    if (index === -1) {
      throw new Error('Override not found')
    }
    const existing = config.items[index]
    if (item.type !== 'remote' && item.type !== 'local') {
      throw new Error('Invalid override type')
    }
    if (existing.type !== undefined && existing.type !== item.type) {
      throw new Error('Override type cannot be changed')
    }
    assertOverrideExt(item.ext, 'write')
    if (existing.ext !== undefined && existing.ext !== item.ext) {
      throw new Error('Override extension cannot be changed')
    }
    const nextItem: IOverrideItem = { ...item, id: existing.id, type: item.type, ext: item.ext }
    if (item.type === 'remote') {
      if (typeof item.url !== 'string' || item.url.trim() === '') {
        throw new Error('Empty URL')
      }
      nextItem.url = parseRemoteUrl(item.url).toString()
    } else {
      if (typeof item.url === 'string' && item.url.trim() !== '') {
        throw new Error('Local override must not have a URL')
      }
      delete nextItem.url
    }
    config.items[index] = nextItem
    return config
  })
}

export async function addOverrideItem(item: Partial<IOverrideItem>): Promise<void> {
  // 先完成下载/落盘（可能耗时数秒），再进入写队列做读-改-写
  const newItem = await createOverride(item)
  await updateOverrideConfig((config) => {
    const index = config.items.findIndex((i) => i.id === newItem.id)
    if (index === -1) {
      config.items.push(newItem)
    } else {
      config.items[index] = newItem
    }
    return config
  })
}

export async function removeOverrideItem(id: string): Promise<void> {
  assertResourceId(id, 'override ID')
  let removedItem: IOverrideItem | undefined
  await updateOverrideConfig((config) => {
    removedItem = config.items?.find((i) => i.id === id)
    config.items = config.items?.filter((i) => i.id !== id)
    return config
  })
  if (!removedItem) return
  const filePath = await resolveOverrideFilePath(id, removedItem.ext, 'read')
  if (existsSync(filePath)) {
    await rm(filePath)
  }
}

async function downloadOverride(url: string, mixedPort: number): Promise<string> {
  const download = async (proxy: chromeRequest.RequestOptions['proxy']): Promise<string> => {
    const res = await chromeRequest.get(url, { proxy, responseType: 'text' })
    // chromeRequest 对任何状态码都会 resolve，不校验会把 404 错误页当成覆写内容写入
    if (res.status < 200 || res.status >= 300) {
      throw Object.assign(new Error(`Override download failed: status ${res.status}`), {
        status: res.status
      })
    }
    const contentLength = Number.parseInt(res.headers['content-length'] || '', 10)
    if (Number.isFinite(contentLength) && contentLength > MAX_OVERRIDE_BYTES) {
      throw Object.assign(
        new Error(`Override exceeds maximum size (${MAX_OVERRIDE_BYTES} bytes)`),
        { code: 'OVERRIDE_TOO_LARGE' }
      )
    }
    const data = res.data as string
    if (Buffer.byteLength(data, 'utf8') > MAX_OVERRIDE_BYTES) {
      throw Object.assign(
        new Error(`Override exceeds maximum size (${MAX_OVERRIDE_BYTES} bytes)`),
        { code: 'OVERRIDE_TOO_LARGE' }
      )
    }
    return data
  }
  // 混合端口为 0 表示代理端口已关闭，此时必须直连，否则会拼出 127.0.0.1:0 的代理
  if (mixedPort === 0) return download(false)
  try {
    // 先走本机代理：GitHub raw 这类地址常常要代理才能访问
    return await download({ protocol: 'http', host: '127.0.0.1', port: mixedPort })
  } catch (proxyError) {
    // 内核没在运行（连不上代理端口）或当前节点不通（代理回 502 等）时直连再试一次，
    // 和订阅下载一样有兜底（#431）。4xx 是地址本身的问题，直连也一样，不再重试
    const status = (proxyError as { status?: number }).status
    const code = (proxyError as { code?: string }).code
    if (code === 'OVERRIDE_TOO_LARGE' || (status !== undefined && status < 500)) throw proxyError
    try {
      return await download(false)
    } catch {
      throw proxyError
    }
  }
}

export async function createOverride(item: Partial<IOverrideItem>): Promise<IOverrideItem> {
  const id = item.id || new Date().getTime().toString(16)
  assertResourceId(id, 'override ID')
  if (item.type !== 'remote' && item.type !== 'local') {
    throw new Error('Invalid override type')
  }
  const ext = item.ext || 'js'
  assertOverrideExt(ext, 'write')
  const newItem = {
    id,
    name: item.name || (item.type === 'remote' ? 'Remote File' : 'Local File'),
    type: item.type,
    ext,
    url: item.url,
    global: item.global || false,
    updated: new Date().getTime()
  } as IOverrideItem
  switch (newItem.type) {
    case 'remote': {
      if (!item.url) throw new Error('Empty URL')
      const remoteUrl = parseRemoteUrl(item.url).toString()
      newItem.url = remoteUrl
      const { 'mixed-port': mixedPort = DEFAULT_MIHOMO_PORTS.mixed } =
        await getControledMihomoConfig()
      const data = await downloadOverride(remoteUrl, mixedPort)
      await setOverride(id, newItem.ext, data)
      break
    }
    case 'local': {
      const data = item.file || ''
      assertStringContent(data, MAX_OVERRIDE_BYTES, 'Override content')
      delete newItem.url
      await setOverride(id, newItem.ext, data)
      break
    }
  }

  return newItem
}

export async function getOverride(id: string, ext: 'js' | 'yaml' | 'log'): Promise<string> {
  const filePath = await resolveOverrideFilePath(id, ext, 'read')
  if (!existsSync(filePath)) {
    return ''
  }
  return await readFile(filePath, 'utf-8')
}

export async function setOverride(id: string, ext: 'js' | 'yaml', content: string): Promise<void> {
  assertStringContent(content, MAX_OVERRIDE_BYTES, 'Override content')
  const filePath = await resolveOverrideFilePath(id, ext, 'write')
  await atomicWriteFile(filePath, content, { encoding: 'utf8' })
}
