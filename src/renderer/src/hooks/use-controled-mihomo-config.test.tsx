import { isValidElement, type ReactNode } from 'react'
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
vi.mock('swr', () => ({
  default: () => ({ data: { 'mixed-port': 7890 }, mutate: h.mutate })
}))
vi.mock('@renderer/utils/ipc', () => ({
  getControledMihomoConfig: vi.fn(),
  patchControledMihomoConfig: h.ipcPatch
}))

interface ControledConfigContextValue {
  patchControledMihomoConfig: (value: Partial<IMihomoConfig>) => Promise<boolean>
}

function findContextValue(node: ReactNode): ControledConfigContextValue | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findContextValue(child)
      if (found) return found
    }
    return undefined
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined
  const value = node.props.value
  if (value && typeof value === 'object' && 'patchControledMihomoConfig' in value) {
    return value as ControledConfigContextValue
  }
  return findContextValue(node.props.children as ReactNode)
}

async function loadContext(): Promise<ControledConfigContextValue> {
  const { ControledMihomoConfigProvider } = await import('./use-controled-mihomo-config')
  const root = ControledMihomoConfigProvider({ children: null }) as ReactNode
  const value = findContextValue(root)
  if (!value) throw new Error('Missing controled mihomo config context value')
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

describe('controled mihomo config patch', () => {
  it('returns true, applies the optimistic patch and refreshes config on success', async () => {
    const context = await loadContext()
    const patchValue: Partial<IMihomoConfig> = { 'mixed-port': 7891 }

    await expect(context.patchControledMihomoConfig(patchValue)).resolves.toBe(true)

    expect(h.ipcPatch).toHaveBeenCalledExactlyOnceWith(patchValue)
    expect(h.mutate).toHaveBeenNthCalledWith(1, expect.any(Function), false)
    expect(h.mutate).toHaveBeenNthCalledWith(2)
    expect(h.showError).not.toHaveBeenCalled()
  })

  it('shows the update error, revalidates and returns false on failure', async () => {
    const context = await loadContext()
    h.ipcPatch.mockRejectedValueOnce(new Error('patch failed'))

    await expect(context.patchControledMihomoConfig({ 'mixed-port': 7891 })).resolves.toBe(false)

    expect(h.showError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'patch failed' }),
      'common.error.updateCoreConfigFailed'
    )
    expect(h.mutate).toHaveBeenNthCalledWith(2)
  })
})
