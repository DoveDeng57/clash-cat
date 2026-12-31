import { describe, expect, it } from 'vitest'
import {
  SMART_CANDIDATE_COUNT_MAX,
  SMART_CANDIDATE_COUNT_MIN,
  SMART_DEFAULT_CANDIDATE_COUNT,
  isSmartDistribution,
  normalizeSmartCandidateCount
} from './smartDistribution'

describe('smartDistribution helpers', () => {
  it('validates supported distribution modes', () => {
    expect(isSmartDistribution('sticky')).toBe(true)
    expect(isSmartDistribution('weighted-random')).toBe(true)
    expect(isSmartDistribution('weighted-round-robin')).toBe(true)
    expect(isSmartDistribution('unknown')).toBe(false)
    expect(isSmartDistribution(undefined)).toBe(false)
  })

  it('normalizes candidate counts into the supported range', () => {
    expect(normalizeSmartCandidateCount('')).toBe(SMART_DEFAULT_CANDIDATE_COUNT)
    expect(normalizeSmartCandidateCount('abc')).toBe(SMART_DEFAULT_CANDIDATE_COUNT)
    expect(normalizeSmartCandidateCount(Number.NaN)).toBe(SMART_DEFAULT_CANDIDATE_COUNT)
    expect(normalizeSmartCandidateCount('0')).toBe(SMART_CANDIDATE_COUNT_MIN)
    expect(normalizeSmartCandidateCount('-5')).toBe(SMART_CANDIDATE_COUNT_MIN)
    expect(normalizeSmartCandidateCount('99')).toBe(SMART_CANDIDATE_COUNT_MAX)
    expect(normalizeSmartCandidateCount('4')).toBe(4)
    expect(normalizeSmartCandidateCount(4.9)).toBe(4)
  })
})
