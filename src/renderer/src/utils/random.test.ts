import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  generateRandomPort,
  generateRandomSecret,
  MAX_RANDOM_PORT,
  MIN_RANDOM_PORT
} from './random'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('generateRandomPort', () => {
  it('maps crypto random values onto the 1024-65535 range', () => {
    const spy = vi.spyOn(globalThis.crypto, 'getRandomValues')
    spy.mockImplementationOnce((array) => {
      ;(array as Uint32Array)[0] = 0
      return array
    })
    expect(generateRandomPort()).toBe(MIN_RANDOM_PORT)

    spy.mockImplementationOnce((array) => {
      ;(array as Uint32Array)[0] = MAX_RANDOM_PORT - MIN_RANDOM_PORT
      return array
    })
    expect(generateRandomPort()).toBe(MAX_RANDOM_PORT)
  })

  it('always produces ports within bounds', () => {
    for (let i = 0; i < 500; i++) {
      const port = generateRandomPort()
      expect(Number.isInteger(port)).toBe(true)
      expect(port).toBeGreaterThanOrEqual(MIN_RANDOM_PORT)
      expect(port).toBeLessThanOrEqual(MAX_RANDOM_PORT)
    }
  })
})

describe('generateRandomSecret', () => {
  it('produces a 32-byte hex secret', () => {
    const secret = generateRandomSecret()

    expect(secret).toMatch(/^[0-9a-f]{64}$/)
  })

  it('pads each byte to two hex digits', () => {
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementationOnce((array) => {
      const bytes = array as Uint8Array
      bytes.set([0x00, 0x01, 0x0f, 0x10, 0xff])
      return array
    })

    expect(generateRandomSecret(5)).toBe('00010f10ff')
  })
})
