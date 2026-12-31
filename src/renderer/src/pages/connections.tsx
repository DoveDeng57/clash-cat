import { useConnectionApps, connectionAppKey } from '@renderer/hooks/use-connection-apps'
import BasePage from '@renderer/components/base/base-page'
import { mihomoCloseAllConnections, mihomoCloseConnection } from '@renderer/utils/ipc'
import { Key, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Badge,
  Button,
  Divider,
  Input,
  Select,
  SelectItem,
  Tab,
  Tabs,
  Dropdown,
  DropdownTrigger,
  DropdownMenu,
  DropdownItem
} from '@heroui/react'
import { calcTraffic } from '@renderer/utils/calc'
import ConnectionItem from '@renderer/components/connections/connection-item'
import ConnectionTable, {
  CONNECTION_TABLE_COLUMNS,
  DEFAULT_CONNECTION_TABLE_COLUMN_KEYS
} from '@renderer/components/connections/connection-table'
import { Virtuoso } from 'react-virtuoso'
import dayjs from '@renderer/utils/dayjs'
import ConnectionDetailModal from '@renderer/components/connections/connection-detail-modal'
import { CgClose, CgTrash } from 'react-icons/cg'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import { HiSortAscending, HiSortDescending } from 'react-icons/hi'
import { MdViewList, MdTableChart } from 'react-icons/md'
import { HiOutlineAdjustmentsHorizontal } from 'react-icons/hi2'
import { includesIgnoreCase } from '@renderer/utils/includes'
import { useTranslation } from 'react-i18next'
import { IoMdPause, IoMdPlay } from 'react-icons/io'
import { useControledMihomoConfig } from '@renderer/hooks/use-controled-mihomo-config'
import { mapWithConcurrency } from '@renderer/utils/concurrency'
import { toast } from '@renderer/components/base/toast'

interface CachedConnectionsSnapshot {
  all: IMihomoConnectionDetail[]
  active: IMihomoConnectionDetail[]
  closed: IMihomoConnectionDetail[]
  updatedAt: number
}
let cachedSnapshot: CachedConnectionsSnapshot = {
  all: [],
  active: [],
  closed: [],
  updatedAt: Date.now()
}
const CONNECTIONS_FILTER_KEY = 'connections-filter'

export function connectionSearchText(connection: IMihomoConnectionDetail): string {
  const metadata = connection.metadata
  return [
    connection.id,
    connection.start,
    connection.rule,
    connection.rulePayload,
    connection.chains.join(' '),
    connection.providerChains.join(' '),
    connection.smartDistribution,
    metadata.network,
    metadata.type,
    metadata.sourceIP,
    metadata.sourceGeoIP.join(' '),
    metadata.sourceIPASN,
    metadata.destinationIP,
    metadata.destinationGeoIP.join(' '),
    metadata.destinationIPASN,
    metadata.sourcePort,
    metadata.destinationPort,
    metadata.inboundIP,
    metadata.inboundPort,
    metadata.inboundName,
    metadata.inboundUser,
    metadata.host,
    metadata.dnsMode,
    metadata.process,
    metadata.processPath,
    metadata.specialProxy,
    metadata.specialRules,
    metadata.remoteDestination,
    metadata.sniffHost
  ]
    .filter(Boolean)
    .join('\0')
}

const Connections: React.FC = () => {
  const { t } = useTranslation()
  const { controledMihomoConfig } = useControledMihomoConfig()
  const { 'find-process-mode': findProcessMode = 'always' } = controledMihomoConfig || {}
  const [filter, setFilter] = useState(() => localStorage.getItem(CONNECTIONS_FILTER_KEY) || '')
  const { appConfig, patchAppConfig } = useAppConfig()
  const appConfigValues: Partial<IAppConfig> = appConfig ?? {}
  const {
    connectionDirection = 'asc',
    connectionOrderBy = 'time',
    connectionViewMode = 'list',
    connectionTableColumns = DEFAULT_CONNECTION_TABLE_COLUMN_KEYS,
    connectionTableColumnWidths,
    connectionTableSortColumn,
    connectionTableSortDirection,
    displayIcon = true,
    displayAppName = true
  } = appConfigValues
  const [connectionsInfo, setConnectionsInfo] = useState<IMihomoConnectionsInfo>()
  const [allConnections, setAllConnections] = useState<IMihomoConnectionDetail[]>(
    cachedSnapshot.all
  )
  const [activeConnections, setActiveConnections] = useState<IMihomoConnectionDetail[]>(
    cachedSnapshot.active
  )
  const [closedConnections, setClosedConnections] = useState<IMihomoConnectionDetail[]>(
    cachedSnapshot.closed
  )
  const connectionApps = useConnectionApps(
    activeConnections,
    closedConnections,
    findProcessMode !== 'off' && (displayIcon || displayAppName)
  )
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false)
  const [selected, setSelected] = useState<IMihomoConnectionDetail>()
  const [tab, setTab] = useState('active')
  const [isPaused, setIsPaused] = useState(false)
  const [viewMode, setViewMode] = useState<'list' | 'table'>(connectionViewMode)
  const [visibleColumns, setVisibleColumns] = useState<Set<string>>(new Set(connectionTableColumns))

  const activeConnectionsRef = useRef(activeConnections)
  const allConnectionsRef = useRef(allConnections)
  const closedConnectionsRef = useRef(closedConnections)

  useEffect(() => {
    activeConnectionsRef.current = activeConnections
    allConnectionsRef.current = allConnections
    closedConnectionsRef.current = closedConnections
  }, [activeConnections, allConnections, closedConnections])

  useEffect(() => {
    localStorage.setItem(CONNECTIONS_FILTER_KEY, filter)
  }, [filter])

  useEffect(() => {
    setViewMode(connectionViewMode)
  }, [connectionViewMode])

  useEffect(() => {
    setVisibleColumns(new Set(connectionTableColumns))
  }, [connectionTableColumns])

  const selectedConnection = useMemo(() => {
    if (!selected) return undefined
    return (
      activeConnections.find((c) => c.id === selected.id) ||
      closedConnections.find((c) => c.id === selected.id) ||
      selected
    )
  }, [selected, activeConnections, closedConnections])

  const handleColumnWidthChange = useCallback(
    async (widths: Record<string, number>) => {
      await patchAppConfig({ connectionTableColumnWidths: widths })
    },
    [patchAppConfig]
  )

  const handleSortChange = useCallback(
    async (column: string, direction: 'asc' | 'desc') => {
      await patchAppConfig({
        connectionTableSortColumn: column,
        connectionTableSortDirection: direction
      })
    },
    [patchAppConfig]
  )

  const filteredConnections = useMemo(() => {
    const connections = tab === 'active' ? activeConnections : closedConnections

    const filtered =
      filter === ''
        ? connections
        : connections.filter((connection) =>
            includesIgnoreCase(connectionSearchText(connection), filter)
          )

    if (viewMode === 'list' && connectionOrderBy) {
      return [...filtered].sort((a, b) => {
        let comparison = 0
        switch (connectionOrderBy) {
          case 'time':
            comparison = dayjs(a.start).unix() - dayjs(b.start).unix()
            break
          case 'upload':
            comparison = a.upload - b.upload
            break
          case 'download':
            comparison = a.download - b.download
            break
          case 'uploadSpeed':
            comparison = (a.uploadSpeed || 0) - (b.uploadSpeed || 0)
            break
          case 'downloadSpeed':
            comparison = (a.downloadSpeed || 0) - (b.downloadSpeed || 0)
            break
        }
        return connectionDirection === 'asc' ? comparison : -comparison
      })
    }

    return filtered
  }, [
    activeConnections,
    closedConnections,
    tab,
    filter,
    connectionDirection,
    connectionOrderBy,
    viewMode
  ])

  const trashAllClosedConnection = useCallback((): void => {
    const trashIds = new Set(closedConnectionsRef.current.map((conn) => conn.id))
    const nextAll = allConnectionsRef.current.filter((conn) => !trashIds.has(conn.id))
    allConnectionsRef.current = nextAll
    closedConnectionsRef.current = []
    cachedSnapshot = { ...cachedSnapshot, all: nextAll, closed: [] }
    setAllConnections(nextAll)
    setClosedConnections([])
  }, [])

  const trashClosedConnection = useCallback((id: string): void => {
    const nextAll = allConnectionsRef.current.filter((conn) => conn.id !== id)
    const nextClosed = closedConnectionsRef.current.filter((conn) => conn.id !== id)
    allConnectionsRef.current = nextAll
    closedConnectionsRef.current = nextClosed
    cachedSnapshot = { ...cachedSnapshot, all: nextAll, closed: nextClosed }
    setAllConnections(nextAll)
    setClosedConnections(nextClosed)
  }, [])

  const closeAllConnections = useCallback(async (): Promise<void> => {
    if (tab !== 'active') {
      trashAllClosedConnection()
      return
    }
    if (filter === '') {
      try {
        await mihomoCloseAllConnections()
        toast.success(t('connections.closeAll'))
      } catch (e) {
        toast.error(String(e))
      }
      return
    }
    if (filteredConnections.length === 0) return

    const results = await mapWithConcurrency(
      filteredConnections,
      8,
      async (conn): Promise<PromiseSettledResult<void>> => {
        const [result] = await Promise.allSettled([mihomoCloseConnection(conn.id)])
        return result
      }
    )
    const failed = results.filter((result) => result.status === 'rejected').length
    const success = results.length - failed
    if (failed === 0) {
      toast.success(t('connections.closeAllSuccess', { success }))
    } else if (success === 0) {
      toast.error(t('connections.closeAllFailed', { failed }))
    } else {
      toast.warning(t('connections.closeAllPartial', { success, failed }))
    }
  }, [tab, filter, filteredConnections, t, trashAllClosedConnection])

  const closeConnection = useCallback(
    (id: string): void => {
      if (tab === 'active') {
        void mihomoCloseConnection(id).catch((e) => {
          toast.error(String(e))
        })
      } else {
        trashClosedConnection(id)
      }
    },
    [tab, trashClosedConnection]
  )

  useEffect(() => {
    let pendingInfo: IMihomoConnectionsInfo | undefined
    let frameId: number | undefined

    const updateConnections = (info: IMihomoConnectionsInfo): void => {
      setConnectionsInfo(info)

      if (!info.connections) return
      const now = Date.now()
      const elapsedSeconds = Math.max((now - cachedSnapshot.updatedAt) / 1000, 0.001)
      // O(n+m) merge using Map instead of O(n²) unionWith
      const allConnsMap = new Map(allConnectionsRef.current.map((c) => [c.id, c]))
      activeConnectionsRef.current.forEach((c) => allConnsMap.set(c.id, c))
      const allConns = Array.from(allConnsMap.values())

      const prevConnMap = new Map(activeConnectionsRef.current.map((c) => [c.id, c]))
      const activeConns = info.connections.map((conn) => {
        const preConn = prevConnMap.get(conn.id)
        return {
          ...conn,
          isActive: true,
          downloadSpeed: preConn
            ? Math.max(0, conn.download - preConn.download) / elapsedSeconds
            : 0,
          uploadSpeed: preConn ? Math.max(0, conn.upload - preConn.upload) / elapsedSeconds : 0
        }
      })
      // O(n+m) difference using Set instead of O(n²) differenceWith
      const activeIdSet = new Set(activeConns.map((c) => c.id))
      const closedConns = allConns
        .filter((c) => !activeIdSet.has(c.id))
        .map((conn) => ({
          ...conn,
          isActive: false,
          downloadSpeed: 0,
          uploadSpeed: 0
        }))

      const sliced = allConns.slice(-(activeConns.length + 200))
      activeConnectionsRef.current = activeConns
      closedConnectionsRef.current = closedConns
      allConnectionsRef.current = sliced
      cachedSnapshot = {
        all: sliced,
        active: activeConns,
        closed: closedConns,
        updatedAt: now
      }
      setActiveConnections(activeConns)
      setClosedConnections(closedConns)
      setAllConnections(sliced)
    }

    const flushFrame = (): void => {
      frameId = undefined
      const latestInfo = pendingInfo
      pendingInfo = undefined
      if (latestInfo && !document.hidden) updateConnections(latestInfo)
    }

    const scheduleFrame = (): void => {
      if (frameId !== undefined || !pendingInfo || document.hidden) return
      frameId = window.requestAnimationFrame(flushFrame)
    }

    const handler = (_e: unknown, ...args: unknown[]): void => {
      const info = args[0] as IMihomoConnectionsInfo | undefined
      if (!info) return
      pendingInfo = info
      scheduleFrame()
    }

    const handleVisibilityChange = (): void => {
      if (document.hidden) {
        if (frameId !== undefined) {
          window.cancelAnimationFrame(frameId)
          frameId = undefined
        }
      } else {
        scheduleFrame()
      }
    }

    let unsubscribe: (() => void) | null = null
    if (!isPaused) {
      unsubscribe = window.electron.ipcRenderer.on('mihomoConnections', handler)
      document.addEventListener('visibilitychange', handleVisibilityChange)
    }

    return (): void => {
      unsubscribe?.()
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      if (frameId !== undefined) window.cancelAnimationFrame(frameId)
      pendingInfo = undefined
    }
  }, [isPaused])

  const openConnectionDetail = useCallback((connection: IMihomoConnectionDetail): void => {
    setSelected(connection)
    setIsDetailModalOpen(true)
  }, [])
  const togglePause = useCallback(() => {
    setIsPaused((prev) => !prev)
  }, [])

  const renderConnectionItem = useCallback(
    (i: number, connection: IMihomoConnectionDetail) => {
      const info = connectionApps[connectionAppKey(connection)]
      const iconUrl = (displayIcon && findProcessMode !== 'off' && info?.icon) || ''
      const displayName = displayAppName && findProcessMode !== 'off' ? info?.name : undefined

      return (
        <ConnectionItem
          setSelected={setSelected}
          setIsDetailModalOpen={setIsDetailModalOpen}
          selected={selected}
          iconUrl={iconUrl}
          displayIcon={displayIcon && findProcessMode !== 'off'}
          displayName={displayName}
          close={closeConnection}
          index={i}
          key={connection.id}
          info={connection}
        />
      )
    },
    [displayIcon, connectionApps, selected, closeConnection, findProcessMode, displayAppName]
  )

  return (
    <BasePage
      title={t('connections.title')}
      header={
        <div className="flex">
          <div className="flex items-center">
            <span className="mx-1 text-gray-400">
              ↑ {calcTraffic(connectionsInfo?.uploadTotal ?? 0)}{' '}
            </span>
            <span className="mx-1 text-gray-400">
              ↓ {calcTraffic(connectionsInfo?.downloadTotal ?? 0)}{' '}
            </span>
          </div>
          <Badge
            className="app-nodrag pointer-events-none mt-2"
            color="primary"
            variant="flat"
            showOutline={false}
            content={filteredConnections.length}
          >
            <Button
              className="app-nodrag ml-1"
              title={
                viewMode === 'list'
                  ? t('connections.table.switchToTable')
                  : t('connections.table.switchToList')
              }
              isIconOnly
              size="sm"
              variant="light"
              onPress={async () => {
                const newMode = viewMode === 'list' ? 'table' : 'list'
                setViewMode(newMode)
                await patchAppConfig({ connectionViewMode: newMode })
              }}
            >
              {viewMode === 'list' ? (
                <MdTableChart className="text-lg" />
              ) : (
                <MdViewList className="text-lg" />
              )}
            </Button>
            <Button
              className="app-nodrag ml-1"
              title={isPaused ? t('connections.resume') : t('connections.pause')}
              isIconOnly
              size="sm"
              variant="light"
              onPress={togglePause}
            >
              {isPaused ? <IoMdPlay className="text-lg" /> : <IoMdPause className="text-lg" />}
            </Button>
            <Button
              className="app-nodrag ml-1"
              title={t('connections.closeAll')}
              isIconOnly
              size="sm"
              variant="light"
              onPress={async () => {
                await closeAllConnections()
              }}
            >
              {tab === 'active' ? <CgClose className="text-lg" /> : <CgTrash className="text-lg" />}
            </Button>
          </Badge>
        </div>
      }
    >
      {isDetailModalOpen && selectedConnection && (
        <ConnectionDetailModal
          onClose={() => setIsDetailModalOpen(false)}
          connection={selectedConnection}
        />
      )}
      <div className="overflow-x-auto sticky top-0 z-40">
        <div className="flex p-2 gap-2">
          <Tabs
            size="sm"
            color={tab === 'active' ? 'primary' : 'danger'}
            selectedKey={tab}
            variant="underlined"
            className="w-fit h-8"
            onSelectionChange={(key: Key) => {
              setTab(key as string)
            }}
          >
            <Tab
              key="active"
              title={
                <Badge
                  color={tab === 'active' ? 'primary' : 'default'}
                  size="sm"
                  shape="circle"
                  variant="flat"
                  content={activeConnections.length}
                  showOutline={false}
                >
                  <span className="p-1">{t('connections.active')}</span>
                </Badge>
              }
            />
            <Tab
              key="closed"
              title={
                <Badge
                  color={tab === 'closed' ? 'danger' : 'default'}
                  size="sm"
                  shape="circle"
                  variant="flat"
                  content={closedConnections.length}
                  showOutline={false}
                >
                  <span className="p-1">{t('connections.closed')}</span>
                </Badge>
              }
            />
          </Tabs>
          <Input
            variant="flat"
            size="sm"
            value={filter}
            placeholder={t('connections.filter')}
            isClearable
            onValueChange={setFilter}
          />

          {viewMode === 'table' && (
            <Dropdown>
              <DropdownTrigger>
                <Button
                  size="sm"
                  variant="flat"
                  startContent={<HiOutlineAdjustmentsHorizontal className="text-2xl" />}
                >
                  {t('connections.table.columns')}
                </Button>
              </DropdownTrigger>
              <DropdownMenu
                aria-label="Column visibility"
                closeOnSelect={false}
                selectionMode="multiple"
                selectedKeys={visibleColumns}
                onSelectionChange={async (keys) => {
                  const newColumns =
                    keys === 'all'
                      ? CONNECTION_TABLE_COLUMNS.map((column) => column.key)
                      : Array.from(keys).map(String)
                  setVisibleColumns(new Set(newColumns))
                  await patchAppConfig({ connectionTableColumns: newColumns })
                }}
              >
                {CONNECTION_TABLE_COLUMNS.map((column) => (
                  <DropdownItem key={column.key}>{t(column.labelKey)}</DropdownItem>
                ))}
              </DropdownMenu>
            </Dropdown>
          )}

          {viewMode === 'list' && (
            <>
              <Select
                classNames={{ trigger: 'data-[hover=true]:bg-default-200' }}
                size="sm"
                className="w-45 min-w-32.75"
                aria-label={t('connections.orderBy')}
                selectedKeys={[connectionOrderBy]}
                disallowEmptySelection={true}
                onSelectionChange={async (v) => {
                  await patchAppConfig({
                    connectionOrderBy: v.currentKey as
                      'time' | 'upload' | 'download' | 'uploadSpeed' | 'downloadSpeed'
                  })
                }}
              >
                <SelectItem key="time">{t('connections.time')}</SelectItem>
                <SelectItem key="upload">{t('connections.uploadAmount')}</SelectItem>
                <SelectItem key="download">{t('connections.downloadAmount')}</SelectItem>
                <SelectItem key="uploadSpeed">{t('connections.uploadSpeed')}</SelectItem>
                <SelectItem key="downloadSpeed">{t('connections.downloadSpeed')}</SelectItem>
              </Select>
              <Button
                size="sm"
                isIconOnly
                className="bg-content2"
                onPress={() => {
                  patchAppConfig({
                    connectionDirection: connectionDirection === 'asc' ? 'desc' : 'asc'
                  })
                }}
              >
                {connectionDirection === 'asc' ? (
                  <HiSortAscending className="text-lg" />
                ) : (
                  <HiSortDescending className="text-lg" />
                )}
              </Button>
            </>
          )}
        </div>
        <Divider />
      </div>
      <div className="h-[calc(100vh-100px)] mt-px">
        {viewMode === 'list' ? (
          <Virtuoso data={filteredConnections} itemContent={renderConnectionItem} />
        ) : (
          <ConnectionTable
            connections={filteredConnections}
            onOpenDetail={openConnectionDetail}
            close={closeConnection}
            visibleColumns={visibleColumns}
            columnWidths={connectionTableColumnWidths}
            sortColumn={connectionTableSortColumn}
            sortDirection={connectionTableSortDirection}
            onColumnWidthChange={handleColumnWidthChange}
            onSortChange={handleSortChange}
          />
        )}
      </div>
    </BasePage>
  )
}

export default Connections
