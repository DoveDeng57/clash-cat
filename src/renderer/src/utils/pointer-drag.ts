export interface PointerDragTarget {
  addEventListener(type: string, listener: EventListener): void
  removeEventListener(type: string, listener: EventListener): void
}

export interface PointerDragHandlers {
  onMove: (clientX: number) => void
  onEnd: (clientX: number) => void
  onCancel: () => void
}

const pointerClientX = (event: Event): number | undefined => {
  const clientX = (event as Partial<PointerEvent>).clientX
  return typeof clientX === 'number' && Number.isFinite(clientX) ? clientX : undefined
}

/**
 * Tracks a window-level pointer drag, coalescing moves into animation frames.
 * The returned cleanup detaches listeners without invoking callbacks.
 */
export function startPointerDrag(
  initialClientX: number,
  handlers: PointerDragHandlers,
  target: PointerDragTarget = window
): () => void {
  let lastClientX = initialClientX
  let frameId: number | undefined
  let finished = false

  const cancelFrame = (): void => {
    if (frameId !== undefined) {
      cancelAnimationFrame(frameId)
      frameId = undefined
    }
  }

  const handleMove = (event: Event): void => {
    if (finished) return
    const clientX = pointerClientX(event)
    if (clientX !== undefined) lastClientX = clientX
    if (frameId !== undefined) return
    frameId = requestAnimationFrame(() => {
      frameId = undefined
      if (!finished) handlers.onMove(lastClientX)
    })
  }

  const cleanup = (): void => {
    if (finished) return
    finished = true
    cancelFrame()
    target.removeEventListener('pointermove', handleMove)
    target.removeEventListener('pointerup', handleUp)
    target.removeEventListener('pointercancel', handleCancel)
    target.removeEventListener('blur', handleBlur)
  }

  const finish = (commit: boolean, event?: Event): void => {
    if (finished) return
    if (event) {
      const clientX = pointerClientX(event)
      if (clientX !== undefined) lastClientX = clientX
    }
    cleanup()
    if (commit) handlers.onEnd(lastClientX)
    else handlers.onCancel()
  }

  const handleUp = (event: Event): void => finish(true, event)
  const handleCancel = (event: Event): void => finish(false, event)
  const handleBlur = (): void => finish(false)

  target.addEventListener('pointermove', handleMove)
  target.addEventListener('pointerup', handleUp)
  target.addEventListener('pointercancel', handleCancel)
  target.addEventListener('blur', handleBlur)

  return cleanup
}
