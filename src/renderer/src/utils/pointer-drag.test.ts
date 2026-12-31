import { afterEach, expect, it, vi } from 'vitest'
import { startPointerDrag, type PointerDragTarget } from './pointer-drag'
import { clampColumnWidth, startColumnResize } from './column-resize'

const createTarget = (): PointerDragTarget & {
  listeners: Map<string, Set<EventListener>>
} => {
  const listeners = new Map<string, Set<EventListener>>()
  return {
    listeners,
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set()
      set.add(listener)
      listeners.set(type, set)
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener)
    }
  }
}

const emit = (target: ReturnType<typeof createTarget>, type: string, event: Event): void => {
  for (const listener of target.listeners.get(type) ?? []) listener(event)
}

const pointerEvent = (clientX: number): Event => ({ clientX }) as unknown as Event

const installFrames = (): { flush: () => void; frames: Map<number, FrameRequestCallback> } => {
  let nextId = 1
  const frames = new Map<number, FrameRequestCallback>()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = nextId++
    frames.set(id, callback)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames.delete(id)
  })
  return {
    frames,
    flush: () => {
      const pending = [...frames.entries()]
      frames.clear()
      for (const [, callback] of pending) callback(0)
    }
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('coalesces pointer moves into frames and commits once on pointerup', () => {
  const target = createTarget()
  const frames = installFrames()
  const onMove = vi.fn()
  const onEnd = vi.fn()
  const onCancel = vi.fn()
  startPointerDrag(10, { onMove, onEnd, onCancel }, target)

  emit(target, 'pointermove', pointerEvent(20))
  emit(target, 'pointermove', pointerEvent(35))
  expect(frames.frames.size).toBe(1)
  expect(onMove).not.toHaveBeenCalled()
  frames.flush()
  expect(onMove).toHaveBeenCalledExactlyOnceWith(35)

  emit(target, 'pointermove', pointerEvent(50))
  emit(target, 'pointerup', pointerEvent(55))
  expect(onEnd).toHaveBeenCalledExactlyOnceWith(55)
  expect(onCancel).not.toHaveBeenCalled()
  expect(frames.frames.size).toBe(0)
  for (const listeners of target.listeners.values()) expect(listeners.size).toBe(0)
})

it('restores and removes listeners on pointercancel and blur', () => {
  for (const cancelType of ['pointercancel', 'blur'] as const) {
    const target = createTarget()
    installFrames()
    const onEnd = vi.fn()
    const onCancel = vi.fn()
    startPointerDrag(10, { onMove: vi.fn(), onEnd, onCancel }, target)

    emit(target, cancelType, pointerEvent(30))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onEnd).not.toHaveBeenCalled()
    for (const listeners of target.listeners.values()) expect(listeners.size).toBe(0)
  }
})

it('cancels pending frames when cleanup runs and ignores later events', () => {
  const target = createTarget()
  const frames = installFrames()
  const onMove = vi.fn()
  const onEnd = vi.fn()
  const onCancel = vi.fn()
  const cleanup = startPointerDrag(10, { onMove, onEnd, onCancel }, target)

  emit(target, 'pointermove', pointerEvent(40))
  expect(frames.frames.size).toBe(1)
  cleanup()
  expect(frames.frames.size).toBe(0)
  emit(target, 'pointerup', pointerEvent(60))
  frames.flush()
  expect(onMove).not.toHaveBeenCalled()
  expect(onEnd).not.toHaveBeenCalled()
  expect(onCancel).not.toHaveBeenCalled()
  cleanup()
})

it('clamps resized column widths and previews, commits, or cancels', () => {
  const target = createTarget()
  const frames = installFrames()
  const onPreview = vi.fn()
  const onCommit = vi.fn()
  const onCancel = vi.fn()
  startColumnResize({
    startX: 100,
    startWidth: 200,
    minWidth: 150,
    onPreview,
    onCommit,
    onCancel,
    target
  })

  emit(target, 'pointermove', pointerEvent(20))
  frames.flush()
  expect(onPreview).toHaveBeenLastCalledWith(150)
  emit(target, 'pointerup', pointerEvent(130))
  expect(onCommit).toHaveBeenCalledExactlyOnceWith(230)
  expect(onCancel).not.toHaveBeenCalled()
  expect(clampColumnWidth(100, 120)).toBe(120)
})
