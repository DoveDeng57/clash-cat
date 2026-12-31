import { overrideLogger } from '../utils/logger'
import { getAppConfig } from './app'
import { addOverrideItem, removeOverrideItem, getOverrideItem, getOverride } from './override'

const SMART_OVERRIDE_ID = 'smart-core-override'

const DEFAULT_SMART_COLLECTOR_SIZE = 100
const MIN_SMART_COLLECTOR_SIZE = 1
const MAX_SMART_COLLECTOR_SIZE = 10000

export function normalizeSmartCollectorSize(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return DEFAULT_SMART_COLLECTOR_SIZE
  }
  return Math.min(MAX_SMART_COLLECTOR_SIZE, Math.max(MIN_SMART_COLLECTOR_SIZE, value))
}

/**
 * Smart 内核的覆写配置模板
 */
export function generateSmartOverrideTemplate(
  useLightGBM: boolean,
  collectData: boolean,
  collectorSize: number
): string {
  const normalizedUseLightGBM = Boolean(useLightGBM)
  const normalizedCollectData = Boolean(collectData)
  const normalizedCollectorSize = normalizeSmartCollectorSize(collectorSize)
  return `
// 配置会在启用 Smart 内核时自动应用

function main(config) {
  try {
    // 确保配置对象存在
    if (!config || typeof config !== 'object') {
      return config
    }

    // 设置 Smart 内核的 profile 配置
    if (!config.profile) {
      config.profile = {}
    }
    config.profile['smart-collector-size'] = ${normalizedCollectorSize}

    // 确保代理组配置存在
    if (!config['proxy-groups']) {
      config['proxy-groups'] = []
    }

    // 确保代理组是数组
    if (!Array.isArray(config['proxy-groups'])) {
      config['proxy-groups'] = []
    }

    const ruleParamsList = ['no-resolve', 'force-remote-dns', 'prefer-ipv6']

    // 按顶层逗号切分规则，避免拆分逻辑规则条件内的逗号
    const splitTopLevelRule = (rule) => {
      const parts = []
      let depth = 0
      let start = 0
      for (let i = 0; i < rule.length; i++) {
        const ch = rule[i]
        if (ch === '(') {
          depth++
        } else if (ch === ')') {
          depth--
          if (depth < 0) return null
        } else if (ch === ',' && depth === 0) {
          parts.push(rule.slice(start, i).trim())
          start = i + 1
        }
      }
      if (depth !== 0) return null
      parts.push(rule.slice(start).trim())
      return parts
    }

    const findRuleTargetIndex = (parts) => {
      if (!parts || parts.length < 2) return -1
      if (parts[0] === 'MATCH') {
        return parts.length === 2 ? 1 : -1
      }
      if (parts.length < 3) return -1
      for (let i = 2; i < parts.length; i++) {
        if (!ruleParamsList.includes(parts[i])) return i
      }
      return -1
    }

    // 首先检查是否存在 url-test 或 load-balance 代理组
    let hasUrlTestOrLoadBalance = false
    for (let i = 0; i < config['proxy-groups'].length; i++) {
      const group = config['proxy-groups'][i]
      if (group && group.type) {
        const groupType = group.type.toLowerCase()
        if (groupType === 'url-test' || groupType === 'load-balance') {
          hasUrlTestOrLoadBalance = true
          break
        }
      }
    }

    // 如果存在 url-test 或 load-balance 代理组，只进行类型转换
    if (hasUrlTestOrLoadBalance) {
      // 记录需要更新引用的代理组名称映射
      const nameMapping = new Map()
      const usedNames = new Set()
      for (let i = 0; i < config['proxy-groups'].length; i++) {
        const existingGroup = config['proxy-groups'][i]
        if (existingGroup && existingGroup.name) {
          usedNames.add(existingGroup.name)
        }
      }
      const makeUniqueName = (baseName) => {
        let candidate = baseName
        let suffix = 2
        while (usedNames.has(candidate)) {
          candidate = baseName + ' (' + suffix + ')'
          suffix++
        }
        usedNames.add(candidate)
        return candidate
      }
      
      for (let i = 0; i < config['proxy-groups'].length; i++) {
        const group = config['proxy-groups'][i]
        if (group && group.type) {
          const groupType = group.type.toLowerCase()
          if (groupType === 'url-test' || groupType === 'load-balance') {
            // 记录原名称和新名称的映射关系
            const originalName = group.name
            
            // 保留原有配置，只修改 type 和添加 Smart 特有配置
            group.type = 'smart'
            
            // 为代理组名称添加 (Smart Group) 后缀，冲突时生成唯一名
            if (group.name && !group.name.includes('(Smart Group)')) {
              const renamed = makeUniqueName(group.name + '(Smart Group)')
              group.name = renamed
              nameMapping.set(originalName, renamed)
            }
            
            // 添加 Smart 特有配置
            if (!group['policy-priority']) {
              group['policy-priority'] = ''  // policy-priority: <1 means lower priority, >1 means higher priority, the default is 1, pattern support regex and string
            }
            group.uselightgbm = ${JSON.stringify(normalizedUseLightGBM)}
            group.collectdata = ${JSON.stringify(normalizedCollectData)}
            
            // 移除 url-test 和 load-balance 特有的配置
            delete group.url
            delete group.interval
            delete group.tolerance
            delete group.lazy
            delete group['expected-status']
            delete group.expected_status
            delete group.strategy
          }
        }
      }
      
      // 更新配置文件中其他位置对代理组名称的引用
      if (nameMapping.size > 0) {
        
        // 更新代理组中的 proxies 字段引用
        if (config['proxy-groups'] && Array.isArray(config['proxy-groups'])) {
          config['proxy-groups'].forEach(group => {
            if (group && group.proxies && Array.isArray(group.proxies)) {
              group.proxies = group.proxies.map(proxyName => {
                if (nameMapping.has(proxyName)) {
                  return nameMapping.get(proxyName)
                }
                return proxyName
              })
            }
          })
        }
        
        // 更新规则中的代理组引用
        if (config.rules && Array.isArray(config.rules)) {
          config.rules = config.rules.map(rule => {
            if (typeof rule === 'string') {
              const parts = splitTopLevelRule(rule)
              if (!parts) return rule
              const targetIndex = findRuleTargetIndex(parts)

              // 只替换策略组名称位置
              if (targetIndex !== -1 && nameMapping.has(parts[targetIndex])) {
                const oldName = parts[targetIndex]
                parts[targetIndex] = nameMapping.get(oldName)
                return parts.join(',')
              }
              return rule
            } else if (typeof rule === 'object' && rule !== null) {
              // 处理对象格式的规则
              ['target', 'proxy'].forEach(field => {
                if (rule[field] && nameMapping.has(rule[field])) {
                  rule[field] = nameMapping.get(rule[field])
                }
              })
            }
            return rule
          })
        }
        
        // 更新其他可能的配置字段引用
        ['mode', 'proxy-mode'].forEach(field => {
          if (config[field] && nameMapping.has(config[field])) {
            config[field] = nameMapping.get(config[field])
          }
        })
      }
      
      return config
    }

    // 如果没有 url-test 或 load-balance 代理组，执行原有逻辑
    
    // 查找现有的 Smart 代理组并更新
    // smartGroupName 记录「实际存在且可被规则引用」的组名：命中已有组时是它自己的名字，
    // 新建时才是 'Smart Group'。规则替换必须用这个名字，否则会指向不存在的组。
    let smartGroupExists = false
    let smartGroupName = ''
    for (let i = 0; i < config['proxy-groups'].length; i++) {
      const group = config['proxy-groups'][i]
      if (group && group.type === 'smart') {
        smartGroupExists = true
        smartGroupName = group.name

        if (!group['policy-priority']) {
          group['policy-priority'] = ''  // policy-priority: <1 means lower priority, >1 means higher priority, the default is 1, pattern support regex and string
        }
        group.uselightgbm = ${JSON.stringify(normalizedUseLightGBM)}
        group.collectdata = ${JSON.stringify(normalizedCollectData)}
        break
      }
    }

    // 如果没有 Smart 组且有可用代理，创建示例组
    if (!smartGroupExists && config.proxies && Array.isArray(config.proxies) && config.proxies.length > 0) {

      // 获取所有代理的名称
      const proxyNames = config.proxies
        .filter(proxy => proxy && typeof proxy === 'object' && proxy.name)
        .map(proxy => proxy.name)

      if (proxyNames.length > 0) {
        const usedNames = new Set()
        for (let i = 0; i < config['proxy-groups'].length; i++) {
          const existingGroup = config['proxy-groups'][i]
          if (existingGroup && existingGroup.name) {
            usedNames.add(existingGroup.name)
          }
        }
        let uniqueSmartGroupName = 'Smart Group'
        let suffix = 2
        while (usedNames.has(uniqueSmartGroupName)) {
          uniqueSmartGroupName = 'Smart Group (' + suffix + ')'
          suffix++
        }
        const smartGroup = {
          name: uniqueSmartGroupName,
          type: 'smart',
          'policy-priority': '',  // policy-priority: <1 means lower priority, >1 means higher priority, the default is 1, pattern support regex and string
          uselightgbm: ${JSON.stringify(normalizedUseLightGBM)},
          collectdata: ${JSON.stringify(normalizedCollectData)},
          proxies: proxyNames
        }
        config['proxy-groups'].unshift(smartGroup)
        smartGroupName = uniqueSmartGroupName
      }
    }

    // 处理规则替换
    // 只有在确实存在可引用的 smart 组时才改写规则。否则（订阅只有 proxy-providers、
    // 没有顶层 proxies，因而没能建组）会把规则目标指向一个不存在的组，内核直接启动失败。
    if (smartGroupName && config.rules && Array.isArray(config.rules)) {

      // 收集所有代理组名称
      const proxyGroupNames = new Set()
      if (config['proxy-groups'] && Array.isArray(config['proxy-groups'])) {
        config['proxy-groups'].forEach(group => {
          if (group && group.name) {
            proxyGroupNames.add(group.name)
          }
        })
      }

      // 添加常见的内置目标
      const builtinTargets = new Set([
        'DIRECT',
        'REJECT',
        'REJECT-DROP',
        'PASS',
        'COMPATIBLE'
      ])

      // 添加常见的规则参数，不应该替换
      const ruleParams = new Set(ruleParamsList)

      let replacedCount = 0
      config.rules = config.rules.map(rule => {
        if (typeof rule === 'string') {
          const parts = splitTopLevelRule(rule)
          if (!parts) return rule
          const targetIndex = findRuleTargetIndex(parts)

          if (targetIndex !== -1 && parts[targetIndex]) {
            const targetValue = parts[targetIndex]
            // 检查是否应该替换
            const shouldReplace = !builtinTargets.has(targetValue) &&
                                 (proxyGroupNames.has(targetValue) ||
                                  !ruleParams.has(targetValue))

            if (shouldReplace) {
              parts[targetIndex] = smartGroupName
              replacedCount++
              return parts.join(',')
            }
          }
          return rule
        } else if (typeof rule === 'object' && rule !== null) {
          // 处理对象格式
          let targetField = ''
          let targetValue = ''

          if (rule.target) {
            targetField = 'target'
            targetValue = rule.target
          } else if (rule.proxy) {
            targetField = 'proxy'
            targetValue = rule.proxy
          }

          if (targetField && targetValue) {
            const shouldReplace = !builtinTargets.has(targetValue) &&
                                 (proxyGroupNames.has(targetValue) ||
                                  !ruleParams.has(targetValue))

            if (shouldReplace) {
              rule[targetField] = smartGroupName
              replacedCount++
            }
          }
        }
        return rule
      })
    }

    return config
  } catch (error) {
    console.error('[Smart Override] Error processing config:', error)
    // 发生错误时返回原始配置，避免破坏整个配置
    return config
  }
}
`
}

/**
 * 创建或更新 Smart 内核覆写配置
 */
export async function createSmartOverride(): Promise<void> {
  try {
    // 获取应用配置
    const {
      smartCoreUseLightGBM = false,
      smartCoreCollectData = false,
      smartCollectorSize = 100
    } = await getAppConfig()

    // 生成覆写模板
    const template = generateSmartOverrideTemplate(
      smartCoreUseLightGBM,
      smartCoreCollectData,
      smartCollectorSize
    )

    // 热重载每次生效前都会重新生成覆写，内容未变时跳过写盘，避免无谓的时间戳刷新
    const existing = await getOverrideItem(SMART_OVERRIDE_ID)
    if (existing) {
      const current = await getOverride(SMART_OVERRIDE_ID, 'js')
      if (current === template) return
    }

    await addOverrideItem({
      id: SMART_OVERRIDE_ID,
      name: 'Smart Core Override',
      type: 'local',
      ext: 'js',
      global: true,
      file: template
    })
  } catch (error) {
    await overrideLogger.error('Failed to create Smart override', error)
    throw error
  }
}

/**
 * 删除 Smart 内核覆写配置
 */
export async function removeSmartOverride(): Promise<void> {
  try {
    const existingOverride = await getOverrideItem(SMART_OVERRIDE_ID)
    if (existingOverride) {
      await removeOverrideItem(SMART_OVERRIDE_ID)
    }
  } catch (error) {
    await overrideLogger.error('Failed to remove Smart override', error)
    throw error
  }
}

/**
 * 根据应用配置管理 Smart 覆写
 */
export async function manageSmartOverride(): Promise<void> {
  const { enableSmartCore = true, enableSmartOverride = true, core } = await getAppConfig()

  if (enableSmartCore && enableSmartOverride && core === 'mihomo-smart') {
    await createSmartOverride()
  } else {
    await removeSmartOverride()
  }
}

/**
 * 检查 Smart 覆写是否存在
 */
export async function isSmartOverrideExists(): Promise<boolean> {
  try {
    const override = await getOverrideItem(SMART_OVERRIDE_ID)
    return !!override
  } catch {
    return false
  }
}
