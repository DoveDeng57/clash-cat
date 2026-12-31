import { startPointerDrag, type PointerDragTarget } from './pointer-drag'

export interface ColumnResizeOptions {
  startX: number
  startWidth: number
  minWidth: number
  onPreview: (width: number) => void
  onCommit: (width: number) => void
  onCancel?: () => void
  target?: PointerDragTarget
}

export const clampColumnWidth = (width: number, minWidth: number): number =>
  Math.max(minWidth, width)

export function startColumnResize(options: ColumnResizeOptions): () => void {
  const { startX, startWidth, minWidth, onPreview, onCommit, onCancel, target } = options
  const widthFor = (clientX: number): number =>
    clampColumnWidth(startWidth + clientX - startX, minWidth)

  return startPointerDrag(
    startX,
    {
      onMove: (clientX) => onPreview(widthFor(clientX)),
      onEnd: (clientX) => onCommit(widthFor(clientX)),
      onCancel: () => onCancel?.()
    },
    target
  )
}
