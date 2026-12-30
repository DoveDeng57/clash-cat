import { useEffect, useReducer } from 'react'

// A single shared 60s timer drives every "x ago" label instead of one interval per row.
const listeners = new Set<() => void>()
let interval: ReturnType<typeof setInterval> | null = null

function ensureTimer(): void {
  if (interval) return
  interval = setInterval(() => {
    for (const listener of listeners) listener()
  }, 60_000)
}

function releaseTimer(): void {
  if (!interval || listeners.size > 0) return
  clearInterval(interval)
  interval = null
}

// Subscribes the component to the shared minute tick and re-renders it on each tick.
export function useRelativeTime(): void {
  const [, forceUpdate] = useReducer((count: number) => count + 1, 0)
  useEffect(() => {
    const listener = (): void => forceUpdate()
    listeners.add(listener)
    ensureTimer()
    return () => {
      listeners.delete(listener)
      releaseTimer()
    }
  }, [])
}
