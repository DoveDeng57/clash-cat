import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Mihomo from './mihomo'

const h = vi.hoisted(() => ({
  hooks: {
    state: [] as unknown[],
    stateCursor: 0
  },
  appConfig: {
    showMixedPort: 7890,
    enableMixedPort: true,
    showSocksPort: 7891,
    enableSocksPort: true,
    showHttpPort: 7892,
    enableHttpPort: true,
    showRedirPort: 7893,
    enableRedirPort: false,
    showTproxyPort: 7894,
    enableTproxyPort: false,
    sysProxy: { enable: true },
    useHotReloadProfile: false
  },
  patchAppConfig: vi.fn(),
  patchControledMihomoConfig: vi.fn(),
  restartCore: vi.fn(),
  mihomoHotReloadConfig: vi.fn(),
  triggerSysProxy: vi.fn(),
  showErrorSync: vi.fn()
}))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useState(initial: unknown) {
    const slot = h.hooks.stateCursor++
    if (!(slot in h.hooks.state))
      h.hooks.state[slot] = typeof initial === 'function' ? initial() : initial
    return [
      h.hooks.state[slot],
      (next: unknown) => {
        h.hooks.state[slot] = typeof next === 'function' ? next(h.hooks.state[slot]) : next
      }
    ]
  },
  useEffect: () => {},
  useMemo: (compute: () => unknown) => compute(),
  useCallback: (callback: unknown) => callback
}))

vi.mock('@heroui/react', () => ({
  Button: 'Button',
  Divider: 'Divider',
  Input: 'Input',
  Select: 'Select',
  SelectItem: 'SelectItem',
  Switch: 'Switch',
  Tooltip: 'Tooltip',
  Modal: 'Modal',
  ModalContent: 'ModalContent',
  ModalHeader: 'ModalHeader',
  ModalBody: 'ModalBody',
  ModalFooter: 'ModalFooter',
  Spinner: 'Spinner',
  Chip: 'Chip',
  useDisclosure: () => ({ isOpen: false, onOpen: vi.fn(), onClose: vi.fn() })
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@renderer/components/base/base-page', () => ({ default: 'BasePage' }))
vi.mock('@renderer/components/base/base-setting-card', () => ({ default: 'SettingCard' }))
vi.mock('@renderer/components/base/base-setting-item', () => ({ default: 'SettingItem' }))
vi.mock('@renderer/components/base/toast', () => ({
  toast: { error: vi.fn(), success: vi.fn() }
}))
vi.mock('@renderer/utils/error-display', () => ({
  showError: vi.fn(),
  showErrorSync: h.showErrorSync
}))
vi.mock('@renderer/hooks/use-app-config', () => ({
  useAppConfig: () => ({
    appConfig: h.appConfig,
    patchAppConfig: h.patchAppConfig
  })
}))
vi.mock('@renderer/hooks/use-controled-mihomo-config', () => ({
  useControledMihomoConfig: () => ({
    controledMihomoConfig: {
      'mixed-port': 7890,
      'socks-port': 7891,
      port: 7892,
      'redir-port': 7893,
      'tproxy-port': 7894
    },
    patchControledMihomoConfig: h.patchControledMihomoConfig
  })
}))
vi.mock('@renderer/utils/init', () => ({ platform: 'win32' }))
vi.mock('@renderer/utils/validate', () => ({
  isValidListenAddress: () => true,
  getError: () => undefined,
  isValid: () => true
}))
vi.mock('@renderer/utils/random', () => ({
  generateRandomPort: () => 10000,
  generateRandomSecret: () => 'random-secret'
}))
vi.mock('@renderer/utils/ipc', () => ({
  checkMihomoCorePermissions: vi.fn(),
  mihomoUpgrade: vi.fn(),
  mihomoHotReloadConfig: h.mihomoHotReloadConfig,
  requestTunPermissions: vi.fn(),
  restartCore: h.restartCore,
  showErrorDialog: vi.fn(),
  triggerSysProxy: h.triggerSysProxy,
  fetchMihomoTags: vi.fn(),
  installSpecificMihomoCore: vi.fn(),
  clearMihomoVersionCache: vi.fn(),
  mihomoUpgradeUI: vi.fn(),
  updateTrayIconImmediate: vi.fn()
}))
vi.mock('@renderer/components/mihomo/interface-modal', () => ({ default: 'InterfaceModal' }))
vi.mock('pubsub-js', () => ({ default: { publish: vi.fn() } }))

function elements(node: ReactNode): Array<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Record<string, unknown>>(node)) return []
  const { children, header, endContent, startContent } = node.props
  return [
    node,
    ...elements(children as ReactNode),
    ...elements(header as ReactNode),
    ...elements(endContent as ReactNode),
    ...elements(startContent as ReactNode)
  ]
}

function renderMihomo(): ReactNode {
  h.hooks.stateCursor = 0
  const tree = Mihomo({})
  if (tree instanceof Promise) throw new Error('Expected a synchronous component')
  return tree
}

function portInputs(tree: ReactNode): Array<
  ReactElement<{
    value: string
    onValueChange: (value: string) => void
    onBlur: () => void
  }>
> {
  return elements(tree).filter(
    (element) => element.type === 'Input' && element.props.max === 65535 && element.props.min === 0
  ) as unknown as Array<
    ReactElement<{
      value: string
      onValueChange: (value: string) => void
      onBlur: () => void
    }>
  >
}

function confirmButton(tree: ReactNode): ReactElement<{ onPress: () => Promise<void> }> {
  const button = elements(tree).find(
    (element) => element.type === 'Button' && element.props.children === 'mihomo.confirm'
  )
  if (!button) throw new Error('Missing confirm button')
  return button as unknown as ReactElement<{ onPress: () => Promise<void> }>
}

beforeEach(() => {
  vi.resetAllMocks()
  h.hooks.state = []
  h.hooks.stateCursor = 0
  h.appConfig = {
    showMixedPort: 7890,
    enableMixedPort: true,
    showSocksPort: 7891,
    enableSocksPort: true,
    showHttpPort: 7892,
    enableHttpPort: true,
    showRedirPort: 7893,
    enableRedirPort: false,
    showTproxyPort: 7894,
    enableTproxyPort: false,
    sysProxy: { enable: true },
    useHotReloadProfile: false
  }
  h.patchAppConfig.mockResolvedValue(true)
  h.patchControledMihomoConfig.mockResolvedValue(true)
  h.restartCore.mockResolvedValue(undefined)
  h.mihomoHotReloadConfig.mockResolvedValue(undefined)
  h.triggerSysProxy.mockResolvedValue(undefined)
})

describe('mihomo port inputs', () => {
  it('allows clearing a port without persisting an invalid value and restores it on blur', () => {
    const initial = renderMihomo()
    const input = portInputs(initial)[0]
    expect(input.props.value).toBe('7890')

    input.props.onValueChange('')

    expect(h.patchAppConfig).not.toHaveBeenCalled()
    const cleared = renderMihomo()
    const clearedInput = portInputs(cleared)[0]
    expect(clearedInput.props.value).toBe('')

    clearedInput.props.onBlur()

    const restored = renderMihomo()
    expect(portInputs(restored)[0].props.value).toBe('7890')
    expect(h.patchAppConfig).not.toHaveBeenCalled()
  })

  it('stops applying the mixed port change when saving the core config fails', async () => {
    const initial = renderMihomo()
    portInputs(initial)[0].props.onValueChange('7895')
    expect(h.patchAppConfig).toHaveBeenCalledWith({ showMixedPort: 7895 })

    h.patchControledMihomoConfig.mockResolvedValue(false)
    const tree = renderMihomo()
    await confirmButton(tree).props.onPress()

    expect(h.patchControledMihomoConfig).toHaveBeenCalledWith({ 'mixed-port': 7895 })
    expect(h.restartCore).not.toHaveBeenCalled()
    expect(h.triggerSysProxy).not.toHaveBeenCalled()
  })

  it('shows restart errors instead of swallowing them', async () => {
    const initial = renderMihomo()
    portInputs(initial)[0].props.onValueChange('7896')
    h.restartCore.mockRejectedValue(new Error('restart failed'))

    const tree = renderMihomo()
    await confirmButton(tree).props.onPress()

    expect(h.showErrorSync).toHaveBeenCalledTimes(1)
    expect(h.triggerSysProxy).not.toHaveBeenCalled()
  })
})
