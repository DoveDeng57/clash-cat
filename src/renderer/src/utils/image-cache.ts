import { getImageDataURL } from '@renderer/utils/ipc'

const MAX_IMAGE_CACHE_ENTRIES = 256

const imageCache = new Map<string, string>()
const pendingRequests = new Map<string, Promise<string | undefined>>()
let cacheGeneration = 0

export function getCachedImageDataURL(url: string): string | undefined {
  return imageCache.get(url)
}

export function ensureImageDataURL(url: string): Promise<string | undefined> {
  const cached = imageCache.get(url)
  if (cached !== undefined) {
    imageCache.delete(url)
    imageCache.set(url, cached)
    return Promise.resolve(cached)
  }

  const pending = pendingRequests.get(url)
  if (pending) return pending

  const generation = cacheGeneration
  const request = getImageDataURL(url)
    .then((dataURL) => {
      if (pendingRequests.get(url) === request) pendingRequests.delete(url)
      if (!dataURL || generation !== cacheGeneration) return dataURL || undefined
      imageCache.delete(url)
      imageCache.set(url, dataURL)
      while (imageCache.size > MAX_IMAGE_CACHE_ENTRIES) {
        const oldest = imageCache.keys().next().value
        if (oldest === undefined) break
        imageCache.delete(oldest)
      }
      return dataURL
    })
    .catch(() => {
      if (pendingRequests.get(url) === request) pendingRequests.delete(url)
      return undefined
    })

  pendingRequests.set(url, request)
  return request
}

export function clearImageCache(): void {
  cacheGeneration++
  imageCache.clear()
  pendingRequests.clear()
}
