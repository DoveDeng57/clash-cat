export const MIN_RANDOM_PORT = 1024
export const MAX_RANDOM_PORT = 65535

export function generateRandomPort(): number {
  const range = MAX_RANDOM_PORT - MIN_RANDOM_PORT + 1
  const limit = Math.floor(0x1_0000_0000 / range) * range
  const buffer = new Uint32Array(1)
  let value: number
  do {
    crypto.getRandomValues(buffer)
    value = buffer[0]
  } while (value >= limit)
  return MIN_RANDOM_PORT + (value % range)
}

export function generateRandomSecret(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}
