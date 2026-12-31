import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  mutate: vi.fn(),
  ipcPatch: vi.fn(),
  showError: vi.fn(),
  t: vi.fn<(key: string) => string>()
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  const useEffect = (): void => {}
  const useCallback = (callback: unknown): unknown => callback
  return {
    ...actual,
    default: { ...actual, useEffect, useCallback },
    useCallback,
    useEffect
  }
})
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: h.t }) }))
vi.mock('@renderer/utils/error-display', () => ({ showError: h.showError }))
vi.mock('@renderer/utils/ipc', () => ({
  getAppConfig: vi.fn(),
  patchAppConfig: h.ipcPatch
}))
vi.mock('./create-config-context', () => ({
  createConfigContext: () => ({
    Provider: 'ConfigProvider',
    useConfig: () => ({ config: undefined, mutate: h.mutate })
  })
}))

interface AppConfigContextValue {
  patchAppConfig: (value: Partial<IAppConfig>) => Promise<boolean>
}

function findContextValue(node: ReactNode): AppConfigContextValue | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findContextValue(child)
      if (found) return found
    }
    return undefined
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined
  const value = node.props.value
  if (value && typeof value === 'object' && 'patchAppConfig' in value) {
    return value as AppConfigContextValue
  }
  return findContextValue(node.props.children as ReactNode)
}

async function loadContext(): Promise<AppConfigContextValue> {
  const { AppConfigProvider } = await import('./use-app-config')
  const root = AppConfigProvider({ children: null })
  if (!isValidElement<{ children?: ReactNode }>(root)) {
    throw new Error('Missing ConfigProvider element')
  }
  const wrapper = root.props.children as ReactElement<{ children?: ReactNode }>
  if (!isValidElement(wrapper)) throw new Error('Missing app config wrapper')
  const Wrapper = wrapper.type as (props: { children?: ReactNode }) => ReactNode
  const value = findContextValue(Wrapper({ children: null }))
  if (!value) throw new Error('Missing app config context value')
  return value
}

beforeEach(() => {
  vi.resetAllMocks()
  h.t.mockImplementation((key: string) => key)
  h.showError.mockResolvedValue(undefined)
  h.ipcPatch.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('app config patch', () => {
  it('returns true and refreshes config after a successful patch', async () => {
    const context = await loadContext()
    const patchValue: Partial<IAppConfig> = { appTheme: 'dark' }

    await expect(context.patchAppConfig(patchValue)).resolves.toBe(true)

    expect(h.ipcPatch).toHaveBeenCalledExactlyOnceWith(patchValue)
    expect(h.showError).not.toHaveBeenCalled()
    expect(h.mutate).toHaveBeenCalledTimes(1)
  })

  it('shows the update error, refreshes config and returns false on failure', async () => {
    const context = await loadContext()
    h.ipcPatch.mockRejectedValueOnce(new Error('patch failed'))

    await expect(context.patchAppConfig({ appTheme: 'dark' })).resolves.toBe(false)

    expect(h.showError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'patch failed' }),
      'common.error.updateAppConfigFailed'
    )
    expect(h.mutate).toHaveBeenCalledTimes(1)
  })
})
