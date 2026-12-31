import { useEffect, useRef, useState } from 'react'
import { getAppInfo } from '@renderer/utils/ipc'
import { platform } from '@renderer/utils/init'

// Linux helpers need connection identity; other platforms can share by executable path.
export function connectionAppKey(connection: IMihomoConnectionDetail): string {
  const file = connection.metadata.processPath || ''
  return platform === 'linux' ? connection.id : platform === 'win32' ? file.toLowerCase() : file
}
const APP_POLL_INTERVAL_MS = 5000
const appSnapshotKey = (metadata: IMihomoConnectionDetail['metadata']): string =>
  `${metadata.processPath}\0${metadata.host}`
const isDocumentHidden = (): boolean => typeof document !== 'undefined' && document.hidden === true

export function useConnectionApps(
  active: IMihomoConnectionDetail[],
  closed: IMihomoConnectionDetail[],
  enabled: boolean
): Record<string, IAppInfo> {
  const latest = useRef({ active, closed })
  latest.current = { active, closed }
  const cacheRef = useRef(
    new Map<string, { info: IAppInfo; expires: number; snapshotKey: string; attempts: number }>()
  )
  const [apps, setApps] = useState<Record<string, IAppInfo>>({})
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let running = false
    const cache = cacheRef.current

    const clearTimer = (): void => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
    }

    const run = async (): Promise<void> => {
      timer = undefined
      if (cancelled || running || isDocumentHidden()) return
      running = true
      try {
        const { active, closed } = latest.current
        const ids = new Set([...active, ...closed].map(connectionAppKey))
        let changed = false
        for (const id of cache.keys())
          if (!ids.has(id)) {
            cache.delete(id)
            changed = true
          }
        // Closed connections keep their last identity: their source port may already be reused.
        const candidates = platform === 'linux' ? active : [...active, ...closed]
        const pending = [
          ...new Map(
            candidates.map((connection) => [connectionAppKey(connection), connection])
          ).entries()
        ].filter(([key, { metadata }]) => {
          const cached = cache.get(key)
          return (
            !cached ||
            cached.expires < Date.now() ||
            cached.snapshotKey !== appSnapshotKey(metadata)
          )
        })
        const batchSize = platform === 'linux' ? 8 : 3
        let currentActive = active
        let live = new Map(active.map((connection) => [connection.id, connection.metadata]))
        for (let i = 0; i < pending.length && !cancelled && !isDocumentHidden(); i += batchSize) {
          if (currentActive !== latest.current.active) {
            currentActive = latest.current.active
            live = new Map(currentActive.map((connection) => [connection.id, connection.metadata]))
          }
          await Promise.all(
            pending.slice(i, i + batchSize).map(async ([id, { metadata }]) => {
              if (platform === 'linux') {
                const current = live.get(id)
                if (!current) return
                metadata = current
              }
              const info = await getAppInfo(metadata).catch(() => ({ name: '', icon: '' }))
              if (cancelled) return
              const snapshotKey = appSnapshotKey(metadata)
              const previous = cache.get(id)
              const attempts =
                info.name && info.icon
                  ? 0
                  : previous?.snapshotKey === snapshotKey
                    ? previous.attempts + 1
                    : 1
              changed ||= previous?.info.name !== info.name || previous?.info.icon !== info.icon
              cache.set(id, {
                info,
                snapshotKey,
                attempts,
                expires:
                  Date.now() +
                  (info.name && info.icon
                    ? 300_000
                    : attempts === 1
                      ? 2000
                      : attempts === 2
                        ? 30_000
                        : 300_000)
              })
            })
          )
          if (!cancelled && changed) {
            setApps(Object.fromEntries([...cache].map(([id, { info }]) => [id, info])))
            changed = false
          }
        }
        if (!cancelled && changed) {
          setApps(Object.fromEntries([...cache].map(([id, { info }]) => [id, info])))
        }
      } finally {
        running = false
        if (!cancelled && !isDocumentHidden() && timer === undefined) {
          timer = setTimeout(() => {
            void run()
          }, APP_POLL_INTERVAL_MS)
        }
      }
    }

    const handleVisibilityChange = (): void => {
      if (isDocumentHidden()) {
        clearTimer()
        return
      }
      if (!running && timer === undefined) void run()
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange)
    }
    void run()
    return (): void => {
      cancelled = true
      clearTimer()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange)
      }
    }
  }, [enabled])
  return apps
}
