import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearImageCache, ensureImageDataURL, getCachedImageDataURL } from './image-cache'

const { getImageDataURL } = vi.hoisted(() => ({
  getImageDataURL: vi.fn<(url: string) => Promise<string>>()
}))

vi.mock('@renderer/utils/ipc', () => ({ getImageDataURL }))

beforeEach(() => {
  clearImageCache()
  getImageDataURL.mockReset()
  getImageDataURL.mockImplementation(async (url) => `data:image/png;base64,${url}`)
})

describe('image-cache', () => {
  it('returns a cached image without calling IPC again and exposes it synchronously', async () => {
    await expect(ensureImageDataURL('https://example.com/a.png')).resolves.toBe(
      'data:image/png;base64,https://example.com/a.png'
    )
    expect(getCachedImageDataURL('https://example.com/a.png')).toBe(
      'data:image/png;base64,https://example.com/a.png'
    )

    await expect(ensureImageDataURL('https://example.com/a.png')).resolves.toBe(
      'data:image/png;base64,https://example.com/a.png'
    )
    expect(getImageDataURL).toHaveBeenCalledTimes(1)
  })

  it('deduplicates concurrent requests for the same URL', async () => {
    let resolveRequest!: (value: string) => void
    getImageDataURL.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveRequest = resolve
        })
    )

    const first = ensureImageDataURL('https://example.com/slow.png')
    const second = ensureImageDataURL('https://example.com/slow.png')
    expect(first).toBe(second)
    resolveRequest('data:image/png;base64,slow')

    await expect(first).resolves.toBe('data:image/png;base64,slow')
    expect(getImageDataURL).toHaveBeenCalledTimes(1)
  })

  it('evicts the least recently used entry beyond 256 entries', async () => {
    for (let i = 0; i < 256; i++) {
      await ensureImageDataURL(`https://example.com/${i}.png`)
    }
    // Touch the oldest entry so the second entry becomes the eviction candidate.
    await ensureImageDataURL('https://example.com/0.png')
    await ensureImageDataURL('https://example.com/256.png')

    expect(getCachedImageDataURL('https://example.com/0.png')).toBeDefined()
    expect(getCachedImageDataURL('https://example.com/1.png')).toBeUndefined()
    expect(getCachedImageDataURL('https://example.com/256.png')).toBeDefined()
  })

  it('resolves undefined on IPC failure and allows retrying', async () => {
    getImageDataURL.mockRejectedValueOnce(new Error('offline'))

    await expect(ensureImageDataURL('https://example.com/fail.png')).resolves.toBeUndefined()
    expect(getCachedImageDataURL('https://example.com/fail.png')).toBeUndefined()

    await expect(ensureImageDataURL('https://example.com/fail.png')).resolves.toBe(
      'data:image/png;base64,https://example.com/fail.png'
    )
    expect(getImageDataURL).toHaveBeenCalledTimes(2)
  })
})
