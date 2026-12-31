import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  state: [] as unknown[],
  cursor: 0,
  effects: [] as Array<() => void | (() => void)>,
  appConfig: {} as Partial<IAppConfig>,
  patchAppConfig: vi.fn<(value: Partial<IAppConfig>) => Promise<boolean>>(),
  showError: vi.fn(),
  setTheme: vi.fn(),
  resolveThemes: vi.fn<() => Promise<{ key: string; label: string; content: string }[]>>(),
  showFloatingWindow: vi.fn<() => Promise<void>>(),
  closeFloatingWindow: vi.fn<() => Promise<void>>(),
  ipc: {} as Record<string, ReturnType<typeof vi.fn>>
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  const useState = (initial: unknown): [unknown, (next: unknown) => void] => {
    const slot = h.cursor++
    if (!(slot in h.state)) {
      h.state[slot] = typeof initial === 'function' ? initial() : initial
    }
    return [
      h.state[slot],
      (next: unknown) => {
        h.state[slot] = typeof next === 'function' ? next(h.state[slot]) : next
      }
    ]
  }
  const useEffect = (effect: () => void | (() => void)): void => {
    h.effects.push(effect)
  }
  const useMemo = <T,>(factory: () => T): T => factory()
  return {
    ...actual,
    default: { ...actual, useState, useEffect, useMemo },
    useState,
    useEffect,
    useMemo
  }
})
vi.mock('@heroui/react', () =>
  Object.fromEntries(
    ['Button', 'Divider', 'Input', 'Select', 'SelectItem', 'Switch', 'Tab', 'Tabs', 'Tooltip'].map(
      (name) => [name, name]
    )
  )
)
vi.mock('react-icons/bi', () => ({ BiSolidFileImport: 'BiSolidFileImport' }))
vi.mock('react-icons/io', () => ({
  IoIosArrowDown: 'IoIosArrowDown',
  IoIosHelpCircle: 'IoIosHelpCircle',
  IoMdCloudDownload: 'IoMdCloudDownload'
}))
vi.mock('react-icons/md', () => ({ MdEditDocument: 'MdEditDocument' }))
vi.mock('swr', () => ({ default: () => ({ data: false, mutate: vi.fn() }) }))
vi.mock('next-themes', () => ({ useTheme: () => ({ setTheme: h.setTheme }) }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { changeLanguage: vi.fn() }
  })
}))
vi.mock('@renderer/hooks/use-app-config', () => ({
  useAppConfig: () => ({ appConfig: h.appConfig, patchAppConfig: h.patchAppConfig })
}))
vi.mock('@renderer/utils/error-display', () => ({ showError: h.showError }))
vi.mock('@renderer/utils/init', () => ({ platform: 'linux' }))
vi.mock('@renderer/utils/debounce', () => ({
  default: <T extends (...args: unknown[]) => void>(func: T, wait: number): T => {
    let timeout: ReturnType<typeof setTimeout> | null = null
    const debounced = ((...args: unknown[]) => {
      if (timeout !== null) clearTimeout(timeout)
      timeout = setTimeout(() => {
        timeout = null
        func(...args)
      }, wait)
    }) as T & { cancel: () => void }
    debounced.cancel = () => {
      if (timeout !== null) {
        clearTimeout(timeout)
        timeout = null
      }
    }
    return debounced
  }
}))
vi.mock('@renderer/utils/ipc', () => h.ipc)
vi.mock('@renderer/components/base/toast', () => ({
  toast: { error: vi.fn() }
}))
vi.mock('../base/base-setting-item', () => ({ default: 'SettingItem' }))
vi.mock('../base/base-setting-card', () => ({ default: 'SettingCard' }))
vi.mock('../base/base-confirm-modal', () => ({ default: 'BaseConfirmModal' }))
vi.mock('./css-editor-modal', () => ({ default: 'CSSEditorModal' }))
vi.mock('./tray-icon-crop-modal', () => ({ default: 'TrayIconCropModal' }))

type InputProps = { placeholder?: string; onValueChange: (value: string) => void }
type SwitchProps = { onValueChange: (value: boolean) => Promise<void> | void }

function elements(node: ReactNode): Array<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Record<string, unknown>>(node)) return []
  return [node, ...elements(node.props.children as ReactNode)]
}

function render(component: () => ReactNode): ReactNode {
  h.cursor = 0
  h.effects = []
  const tree = component()
  if (tree instanceof Promise) throw new Error('Expected a synchronous component')
  return tree
}

function runEffects(): Array<() => void> {
  const cleanups: Array<() => void> = []
  for (const effect of h.effects) {
    const cleanup = effect()
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  }
  return cleanups
}

function findSettingSwitch(tree: ReactNode, title: string): SwitchProps {
  const setting = elements(tree).find(
    (element) => element.type === 'SettingItem' && element.props.title === title
  )
  if (!setting) throw new Error(`Missing setting ${title}`)
  const control = elements(setting.props.children as ReactNode).find(
    (element) => element.type === 'Switch'
  )
  if (!control) throw new Error(`Missing switch for ${title}`)
  return control.props as unknown as SwitchProps
}

const defaultIpc = {
  applyTheme: vi.fn(),
  checkAutoRun: vi.fn(),
  closeFloatingWindow: h.closeFloatingWindow,
  closeTrayIcon: vi.fn(),
  disableAutoRun: vi.fn(),
  enableAutoRun: vi.fn(),
  fetchThemes: vi.fn(),
  getFilePath: vi.fn(),
  importThemes: vi.fn(),
  readImageFileDataURL: vi.fn(),
  recreateFloatingWindow: vi.fn(),
  resolveThemes: h.resolveThemes,
  showFloatingWindow: h.showFloatingWindow,
  showTrayIcon: vi.fn(),
  startMonitor: vi.fn(),
  updateTrayIcon: vi.fn(),
  writeTheme: vi.fn(),
  relaunchApp: vi.fn()
}

beforeEach(() => {
  vi.resetAllMocks()
  h.state = []
  h.cursor = 0
  h.effects = []
  h.appConfig = { githubProxy: 'auto', showFloatingWindow: false }
  h.patchAppConfig.mockResolvedValue(true)
  h.showError.mockResolvedValue(undefined)
  h.resolveThemes.mockResolvedValue([])
  h.showFloatingWindow.mockResolvedValue(undefined)
  h.closeFloatingWindow.mockResolvedValue(undefined)
  h.ipc = { ...defaultIpc }
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function loadComponent(): Promise<(props: Record<string, never>) => ReactNode> {
  const module = await import('./general-config')
  return module.default as unknown as (props: Record<string, never>) => ReactNode
}

describe('general config async actions', () => {
  it('reports theme resolution failures instead of leaving a rejected promise', async () => {
    const error = new Error('theme resolution failed')
    h.resolveThemes.mockRejectedValueOnce(error)
    const GeneralConfig = await loadComponent()
    render(() => GeneralConfig({}))
    runEffects()
    await Promise.resolve()
    await Promise.resolve()

    expect(h.showError).toHaveBeenCalledExactlyOnceWith(error)
  })

  it('cancels the debounced github proxy patch on unmount', async () => {
    vi.useFakeTimers()
    h.appConfig = { githubProxy: 'https://proxy.example' }
    const GeneralConfig = await loadComponent()
    const tree = render(() => GeneralConfig({}))
    const cleanups = runEffects()
    const input = elements(tree).find(
      (element) =>
        element.type === 'Input' &&
        element.props.placeholder === 'settings.githubProxy.customPlaceholder'
    )
    expect(input).toBeDefined()

    ;(input!.props as unknown as InputProps).onValueChange('https://next.example')
    for (const cleanup of cleanups) cleanup()
    await vi.advanceTimersByTimeAsync(1000)

    expect(h.patchAppConfig).not.toHaveBeenCalled()
  })

  it('patches github proxy after the debounce delay when mounted', async () => {
    vi.useFakeTimers()
    h.appConfig = { githubProxy: 'https://proxy.example' }
    const GeneralConfig = await loadComponent()
    const tree = render(() => GeneralConfig({}))
    runEffects()
    const input = elements(tree).find(
      (element) =>
        element.type === 'Input' &&
        element.props.placeholder === 'settings.githubProxy.customPlaceholder'
    )
    ;(input!.props as unknown as InputProps).onValueChange('https://next.example')
    await vi.advanceTimersByTimeAsync(500)

    expect(h.patchAppConfig).toHaveBeenCalledExactlyOnceWith({
      githubProxy: 'https://next.example'
    })
  })

  it('does not toggle the floating window when saving the setting fails', async () => {
    h.patchAppConfig.mockResolvedValueOnce(false)
    const GeneralConfig = await loadComponent()
    const tree = render(() => GeneralConfig({}))
    const toggle = findSettingSwitch(tree, 'settings.showFloatingWindow')

    await toggle.onValueChange(true)

    expect(h.patchAppConfig).toHaveBeenCalledWith({ showFloatingWindow: true })
    expect(h.showFloatingWindow).not.toHaveBeenCalled()
  })

  it('shows or closes the floating window after the setting is saved', async () => {
    const GeneralConfig = await loadComponent()
    const tree = render(() => GeneralConfig({}))
    const toggle = findSettingSwitch(tree, 'settings.showFloatingWindow')

    await toggle.onValueChange(true)

    expect(h.patchAppConfig).toHaveBeenCalledWith({ showFloatingWindow: true })
    expect(h.showFloatingWindow).toHaveBeenCalledOnce()
  })
})
