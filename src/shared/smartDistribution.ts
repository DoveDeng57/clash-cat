export const SMART_DISTRIBUTIONS = ['sticky', 'weighted-random', 'weighted-round-robin'] as const

export const SMART_DEFAULT_DISTRIBUTION: SmartDistribution = 'sticky'
export const SMART_DEFAULT_CANDIDATE_COUNT = 3
export const SMART_CANDIDATE_COUNT_MIN = 1
export const SMART_CANDIDATE_COUNT_MAX = 10

export function isSmartDistribution(value: unknown): value is SmartDistribution {
  return typeof value === 'string' && (SMART_DISTRIBUTIONS as readonly string[]).includes(value)
}

export const SMART_DISTRIBUTION_LABEL_KEYS: Record<SmartDistribution, string> = {
  sticky: 'mihomo.smartDistribution.sticky',
  'weighted-random': 'mihomo.smartDistribution.weightedRandom',
  'weighted-round-robin': 'mihomo.smartDistribution.weightedRoundRobin'
}
